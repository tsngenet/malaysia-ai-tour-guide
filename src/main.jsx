import React, { useEffect, useState, useMemo, useCallback, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { TOURS, DEFAULT_TOUR_ID, getTourById, getToursStore, fetchTourByIdOrCodeAsync } from './data/tours.js';
import { createArrivalState, evaluateJourneyProgress, shouldAdvanceAfterExit, JOURNEY_STATUS } from './lib/journeyEngine.js';
import { speechEngine } from './lib/speechEngine.js';
import { getTranslation } from './lib/i18n.js';
import { LandingPage } from './components/LandingPage.jsx';
import { WelcomeScreen } from './components/WelcomeScreen.jsx';
import { LocationPromptModal } from './components/LocationPromptModal.jsx';
import { LiveTourView } from './components/LiveTourView.jsx';
import { PlaceDetailView } from './components/PlaceDetailView.jsx';
import { AskGuideModal } from './components/AskGuideModal.jsx';
import { PassengerShareModal } from './components/PassengerShareModal.jsx';
import { TourDrawer } from './components/TourDrawer.jsx';
import { JourneyCompleteView } from './components/JourneyCompleteView.jsx';
// Operator / POI screens are loaded on demand so anonymous passengers
// opening a QR link do not download the driver tools up front.
const OperatorTourBuilder = lazy(() =>
  import('./components/OperatorTourBuilder.jsx').then((m) => ({ default: m.OperatorTourBuilder }))
);
const OperatorReviewView = lazy(() =>
  import('./components/OperatorReviewView.jsx').then((m) => ({ default: m.OperatorReviewView }))
);
const PoiMapView = lazy(() =>
  import('./components/PoiMapView.jsx').then((m) => ({ default: m.PoiMapView }))
);
const DriverWorkspace = lazy(() => import('./components/DriverWorkspace.jsx').then(m=>({default:m.DriverWorkspace})));
const PoiCollectView = lazy(() =>
  import('./components/PoiCollectView.jsx').then((m) => ({ default: m.PoiCollectView }))
);
import './styles/app.css';
import './styles/poi.css';

export const SCREENS = {
  LANDING: 'LANDING',
  WELCOME: 'WELCOME',
  LOCATION_PROMPT: 'LOCATION_PROMPT',
  LIVE_TOUR: 'LIVE_TOUR',
  PLACE: 'PLACE',
  COMPLETED: 'COMPLETED',
  OPERATOR_BUILDER: 'OPERATOR_BUILDER',
  OPERATOR_REVIEW: 'OPERATOR_REVIEW',
  POI_MAP: 'POI_MAP',
  POI_COLLECT: 'POI_COLLECT',
  DRIVER_WORKSPACE: 'DRIVER_WORKSPACE'
};

function parseRouteFromUrl() {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const pathname = window.location.pathname.replace(/^\//, '');
  const searchParams = new URLSearchParams(window.location.search);
  const tourParam = searchParams.get('tour') || searchParams.get('code');

  const rawRoute = hash || pathname;
  if (rawRoute === 'driver') return { screen: SCREENS.DRIVER_WORKSPACE };

  if (rawRoute === 'operator' || rawRoute.startsWith('operator/')) {
    return { screen: SCREENS.OPERATOR_BUILDER };
  }
  if (rawRoute === 'map' || rawRoute.startsWith('map/')) {
    return { screen: SCREENS.POI_MAP };
  }
  if (rawRoute === 'poi' || rawRoute.startsWith('poi/')) {
    return { screen: SCREENS.POI_COLLECT };
  }
  if (rawRoute === 'review' || rawRoute.startsWith('review/')) {
    return { screen: SCREENS.OPERATOR_REVIEW };
  }
  if (rawRoute.startsWith('place/')) {
    const placeId = rawRoute.split('/')[1];
    return { screen: SCREENS.PLACE, placeId };
  }
  if (rawRoute.startsWith('live/')) {
    const tourId = rawRoute.split('/')[1] || DEFAULT_TOUR_ID;
    return { screen: SCREENS.LIVE_TOUR, tourId };
  }
  if (rawRoute.startsWith('tour/') || rawRoute.startsWith('t/')) {
    const tourId = rawRoute.split('/')[1] || DEFAULT_TOUR_ID;
    return { screen: SCREENS.WELCOME, tourId };
  }
  if (tourParam) {
    return { screen: SCREENS.WELCOME, tourId: tourParam };
  }

  return { screen: SCREENS.LANDING };
}

function App() {
  const initialRoute = useMemo(() => parseRouteFromUrl(), []);
  const [screen, setScreen] = useState(initialRoute.screen);
  const [language, setLanguage] = useState('en');
  const [activeTour, setActiveTour] = useState(() => {
    if (initialRoute.tourId) {
      const match = getTourById(initialRoute.tourId, false);
      if (match) return match;
    }
    return getTourById(DEFAULT_TOUR_ID, true) || TOURS[DEFAULT_TOUR_ID];
  });
  const [tourError, setTourError] = useState(null);
  const [isLoadingTour, setIsLoadingTour] = useState(false);
  const [activePlaceId, setActivePlaceId] = useState(initialRoute.placeId || 'batu-caves');
  const [currentStopIndex, setCurrentStopIndex] = useState(0);
  const [visitedStopIds, setVisitedStopIds] = useState(() => new Set());
  
  // Geolocation state
  const [pos, setPos] = useState(null);
  const [isGpsActive, setIsGpsActive] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('idle');
  const stopGps = React.useRef(() => {});

  // Active Modals
  const [showAsk, setShowAsk] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showItinerary, setShowItinerary] = useState(false);
  const [askStop, setAskStop] = useState(null);
  const [arrivalNotice, setArrivalNotice] = useState(null);
  const [autoNarration, setAutoNarration] = useState(() => {
    try {
      return window.localStorage.getItem('maig_auto_narration') !== 'off';
    } catch {
      return true;
    }
  });

  // On mount: resolve remote tour or invalid code (Requirement 9)
  useEffect(() => {
    if (initialRoute.tourId) {
      const local = getTourById(initialRoute.tourId, false);
      if (local) {
        setActiveTour(local);
        setTourError(null);
      } else {
        setIsLoadingTour(true);
        fetchTourByIdOrCodeAsync(initialRoute.tourId).then((fetched) => {
          setIsLoadingTour(false);
          if (fetched) {
            setActiveTour(fetched);
            setTourError(null);
          } else {
            setTourError({
              code: initialRoute.tourId,
              message: 'Tour itinerary was not found or has expired.'
            });
          }
        }).catch(() => {
          setIsLoadingTour(false);
          setTourError({
            code: initialRoute.tourId,
            message: 'Unable to load tour itinerary at this time.'
          });
        });
      }
    }
  }, [initialRoute.tourId]);

  // Route Synchronization Helper
  const navigateTo = useCallback((newScreen, params = {}) => {
    setShowAsk(false);
    setShowShare(false);
    setShowItinerary(false);
    setScreen(newScreen);
    if (params.tourId) {
      const local = getTourById(params.tourId, false);
      if (local) {
        setActiveTour(local);
        setTourError(null);
      } else {
        setIsLoadingTour(true);
        fetchTourByIdOrCodeAsync(params.tourId).then((fetched) => {
          setIsLoadingTour(false);
          if (fetched) {
            setActiveTour(fetched);
            setTourError(null);
          } else {
            setTourError({
              code: params.tourId,
              message: 'Tour itinerary was not found or has expired.'
            });
          }
        }).catch(() => {
          setIsLoadingTour(false);
          setTourError({
            code: params.tourId,
            message: 'Unable to load tour itinerary.'
          });
        });
      }
    }
    if (params.placeId) {
      setActivePlaceId(params.placeId);
    }

    // Update URL hash safely for client-side routing
    if (newScreen === SCREENS.LANDING) {
      window.history.pushState(null, '', '/');
    } else if (newScreen === SCREENS.WELCOME) {
      const tId = params.tourId || activeTour.tourId;
      window.history.pushState(null, '', `/#/tour/${tId}`);
    } else if (newScreen === SCREENS.LIVE_TOUR) {
      window.history.pushState(null, '', `/#/live/${activeTour.tourId}`);
    } else if (newScreen === SCREENS.PLACE) {
      const pId = params.placeId || activePlaceId;
      window.history.pushState(null, '', `/#/place/${pId}`);
    } else if (newScreen === SCREENS.OPERATOR_BUILDER) {
      window.history.pushState(null, '', `/#/operator`);
    } else if (newScreen === SCREENS.DRIVER_WORKSPACE) {
      window.history.pushState(null, '', '/#/driver');
    } else if (newScreen === SCREENS.POI_MAP) {
      window.history.pushState(null, '', '/#/map');
    } else if (newScreen === SCREENS.POI_COLLECT) {
      window.history.pushState(null, '', '/#/poi');
    } else if (newScreen === SCREENS.OPERATOR_REVIEW) {
      window.history.pushState(null, '', `/#/review`);
    }
  }, [activeTour.tourId, activePlaceId]);

  // Listen for browser forward/backward navigation
  useEffect(() => {
    const handlePopState = () => {
      setShowAsk(false);
      setShowShare(false);
      setShowItinerary(false);
      const parsed = parseRouteFromUrl();
      setScreen(parsed.screen);
      if (parsed.tourId) {
        const local = getTourById(parsed.tourId, false);
        if (local) {
          setActiveTour(local);
          setTourError(null);
        } else {
          setIsLoadingTour(true);
          fetchTourByIdOrCodeAsync(parsed.tourId).then((fetched) => {
            setIsLoadingTour(false);
            if (fetched) {
              setActiveTour(fetched);
              setTourError(null);
            } else {
              setTourError({
                code: parsed.tourId,
                message: 'Tour itinerary was not found or has expired.'
              });
            }
          });
        }
      }
      if (parsed.placeId) {
        setActivePlaceId(parsed.placeId);
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  // Register service worker for offline / PWA support
  useEffect(() => {
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloaded) return;
        const recording = document.querySelector('[data-recording="true"]');
        if (recording) return;
        reloaded = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        const activateWaiting = (worker) => {
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              worker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        };
        if (reg.waiting && navigator.serviceWorker.controller) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        reg.addEventListener('updatefound', () => activateWaiting(reg.installing));
      }).catch(() => {});
    }
  }, []);

  // A published tour or a manual journey must never inherit another trip's GPS.
  useEffect(() => {
    if (screen !== SCREENS.LIVE_TOUR) {
      stopGps.current();
      setPos(null);
      setIsGpsActive(false);
      setGpsStatus('idle');
    }
  }, [screen]);
  useEffect(() => () => stopGps.current(), []);

  // Evaluate Journey State using Haversine & Configurable Trigger Radii.
  // arrivalStateRef carries the hysteresis for the current journey: it resets
  // automatically when the active stop changes, and a fresh object is created
  // whenever the tour changes so a held HERE never leaks across journeys.
  const arrivalStateRef = React.useRef(createArrivalState());
  const announcedRef = React.useRef(new Set());
  const arrivedStopRef = React.useRef(null);
  const lastStopIdRef = React.useRef(null);
  useEffect(() => {
    arrivalStateRef.current = createArrivalState();
    announcedRef.current = new Set();
    arrivedStopRef.current = null;
    lastStopIdRef.current = null;
    setArrivalNotice(null);
    setCurrentStopIndex(0);
    setVisitedStopIds(new Set());
  }, [activeTour.tourId, activeTour.id]);

  const journeyState = useMemo(() => {
    return evaluateJourneyProgress({
      currentPos: pos,
      stops: activeTour.stops,
      currentIndex: currentStopIndex,
      visitedIds: visitedStopIds,
      lang: language,
      arrivalState: arrivalStateRef.current
    });
  }, [pos, activeTour.stops, activeTour.id, currentStopIndex, visitedStopIds, language]);

  // Automatic arrival: announce once per stop (hysteresis prevents GPS jitter
  // from re-triggering) and advance only after a genuine departure.
  useEffect(() => {
    if (screen !== SCREENS.LIVE_TOUR || !isGpsActive) return;
    const stop = journeyState.currentStop;
    const stopId = stop?.stopId || null;
    const status = journeyState.currentStatus;

    if (stopId !== lastStopIdRef.current) {
      lastStopIdRef.current = stopId;
      arrivedStopRef.current = null;
      setArrivalNotice(null);
    }

    if (status === JOURNEY_STATUS.HERE && stopId) {
      arrivedStopRef.current = stopId;
      if (!announcedRef.current.has(stopId)) {
        announcedRef.current.add(stopId);
        setArrivalNotice({ stopId, title: stop.name });
        if (autoNarration) {
          const text = `${stop.name}. ${stop.narration || stop.shortIntro || ''}`;
          speechEngine.speak(text, language);
        }
      }
    } else if (shouldAdvanceAfterExit(journeyState, arrivedStopRef.current)) {
      arrivedStopRef.current = null;
      if (stopId) {
        setVisitedStopIds(prev => new Set([...prev, stopId]));
      }
      setCurrentStopIndex(idx => (idx + 1 < activeTour.stops.length ? idx + 1 : idx));
    }
  }, [screen, isGpsActive, journeyState.distanceMeters, journeyState.currentStatus, journeyState.currentStop?.stopId, journeyState.nextStop?.stopId, journeyState.currentStop?.name, autoNarration, language, activeTour.stops.length]);

  const toggleAutoNarration = useCallback(() => {
    setAutoNarration((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('maig_auto_narration', next ? 'on' : 'off');
      } catch {
        // Storage may be unavailable in private mode.
      }
      return next;
    });
  }, []);

  const replayNarration = useCallback(() => {
    const stop = journeyState.currentStop;
    if (!stop) return;
    speechEngine.speak(`${stop.name}. ${stop.narration || stop.shortIntro || ''}`, language);
  }, [journeyState.currentStop, language]);

  const openAskForStop = useCallback((stopArg) => {
    const isStopObject =
      stopArg &&
      typeof stopArg === 'object' &&
      !(typeof Event !== 'undefined' && stopArg instanceof Event) &&
      (stopArg.stopId || stopArg.placeId || stopArg.id);
    setAskStop(isStopObject ? stopArg : null);
    setShowAsk(true);
  }, []);

  function startLocationTracking() {
    stopGps.current();
    if (screen !== SCREENS.LIVE_TOUR) navigateTo(SCREENS.LIVE_TOUR);
    if (!navigator.geolocation) {
      setGpsStatus('unavailable');
      return;
    }
    setGpsStatus('requesting');
    let active = true;
    let id;
    stopGps.current = () => {
      active = false;
      if (id != null) navigator.geolocation.clearWatch(id);
      id = null;
    };
    const failed = (err) => {
      if (!active) return;
      setPos(null);
      setIsGpsActive(false);
      setGpsStatus(err?.code === 1 ? 'denied' : 'unavailable');
      if (err?.code === 1) stopGps.current();
    };
    try {
      id = navigator.geolocation.watchPosition(({ coords }) => {
        if (!active) return;
        setPos({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
        setIsGpsActive(true);
        setGpsStatus('granted');
      }, failed, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
    } catch (error) {
      failed(error);
    }
  }

  // Handle stop progression
  function handleNextStop() {
    if (journeyState.currentStop) {
      setVisitedStopIds(prev => new Set([...prev, journeyState.currentStop.stopId]));
    }
    if (currentStopIndex + 1 < activeTour.stops.length) {
      setCurrentStopIndex(prev => prev + 1);
    } else {
      setScreen(SCREENS.COMPLETED);
    }
  }

  function handlePrevStop() {
    if (currentStopIndex > 0) {
      setCurrentStopIndex(prev => prev - 1);
    }
  }

  const t = (k) => getTranslation(language, k);

  return (
    <main className="app-shell">
      {/* Tour Not Found Error Screen (Requirement 9) */}
      {tourError && (
        <div className="tour-error-screen" data-testid="tour-error-screen">
          <div className="tour-error-card">
            <div className="tour-error-badge">TOUR NOT FOUND</div>
            <h2 className="tour-error-title">Tour Itinerary Not Available</h2>
            <p className="tour-error-text">
              The tour code or link <strong className="tour-code-highlight">"{tourError.code}"</strong> could not be located.
              The itinerary may have expired, or the code was mistyped.
            </p>
            <div className="tour-error-actions">
              <button
                type="button"
                className="btn-primary-pill"
                onClick={() => {
                  setTourError(null);
                  navigateTo(SCREENS.LANDING);
                }}
                data-testid="btn-enter-another-code"
              >
                Enter Another Tour Code
              </button>
              <button
                type="button"
                className="btn-secondary-pill"
                onClick={() => {
                  setTourError(null);
                  const def = getTourById(DEFAULT_TOUR_ID, true);
                  if (def) setActiveTour(def);
                  navigateTo(SCREENS.WELCOME, { tourId: DEFAULT_TOUR_ID });
                }}
              >
                View Sample Tour (KL - Melaka)
              </button>
              <button
                type="button"
                className="btn-link-action"
                onClick={() => {
                  setTourError(null);
                  navigateTo(SCREENS.OPERATOR_BUILDER);
                }}
              >
                Go to Driver Route Builder →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tour Loading Overlay */}
      {isLoadingTour && (
        <div className="tour-loading-screen" data-testid="tour-loading-screen">
          <div className="tour-loading-spinner" />
          <p className="tour-loading-text">Loading tour itinerary...</p>
        </div>
      )}

      {/* 1. Public Marketing Landing & Tour Code Entry */}
      {!tourError && screen === SCREENS.LANDING && (
        <LandingPage
          onStartTourWithCode={(tourId) => navigateTo(SCREENS.WELCOME, { tourId })}
          onExploreDefaultTour={() => navigateTo(SCREENS.WELCOME, { tourId: DEFAULT_TOUR_ID })}
          onOpenOperator={() => navigateTo(SCREENS.OPERATOR_BUILDER)}
          onOpenDriver={() => navigateTo(SCREENS.DRIVER_WORKSPACE)}
        />
      )}

      {/* 2. Direct Passenger Welcome Screen (Language selector & Start Tour) */}
      {!tourError && screen === SCREENS.WELCOME && (
        <WelcomeScreen
          language={language}
          onSelectLanguage={setLanguage}
          onStartTour={() => setScreen(SCREENS.LOCATION_PROMPT)}
          onOpenOperator={() => navigateTo(SCREENS.OPERATOR_BUILDER)}
        />
      )}

      {/* 3. Location Permission Explainer Modal */}
      {screen === SCREENS.LOCATION_PROMPT && (
        <LocationPromptModal
          language={language}
          onAllowLocation={startLocationTracking}
          onContinueManual={() => {
            setIsGpsActive(false);
            navigateTo(SCREENS.LIVE_TOUR);
          }}
        />
      )}

      {/* 4. Live Tour Main Experience */}
      {screen === SCREENS.LIVE_TOUR && (
        <LiveTourView
          tour={activeTour}
          currentStop={journeyState.currentStop}
          currentStatus={journeyState.currentStatus}
          distanceMeters={journeyState.distanceMeters}
          nextStop={journeyState.nextStop}
          language={language}
          isGpsActive={isGpsActive}
          gpsStatus={gpsStatus}
          onRequestGps={startLocationTracking}
          userPosition={pos}
          autoNarration={autoNarration}
          onToggleAutoNarration={toggleAutoNarration}
          onReplayNarration={replayNarration}
          arrivalNotice={arrivalNotice}
          onOpenAsk={openAskForStop}
          onOpenShare={() => setShowShare(true)}
          onOpenItinerary={() => setShowItinerary(true)}
          onNextStop={handleNextStop}
          onPrevStop={handlePrevStop}
          onCompleteTour={() => {
            if (journeyState.currentStop?.stopId) {
              setVisitedStopIds(prev => new Set([...prev, journeyState.currentStop.stopId]));
            }
            setScreen(SCREENS.COMPLETED);
          }}
          onBackToWelcome={() => navigateTo(SCREENS.LANDING)}
          onViewPlace={(placeId) => navigateTo(SCREENS.PLACE, { placeId })}
        />
      )}

      {/* 5. Passenger-Safe Approved Place Content */}
      {screen === SCREENS.PLACE && (
        <PlaceDetailView
          placeId={activePlaceId}
          language={language}
          onBack={() => navigateTo(SCREENS.LIVE_TOUR)}
        />
      )}

      {/* 6. Journey Completed View (Digital Keepsake) */}
      {screen === SCREENS.COMPLETED && (
        <JourneyCompleteView
          tour={activeTour}
          visitedStopIds={visitedStopIds}
          language={language}
          onRestartTour={() => {
            setCurrentStopIndex(0);
            setVisitedStopIds(new Set());
            navigateTo(SCREENS.LIVE_TOUR);
          }}
          onReturnHome={() => {
            setCurrentStopIndex(0);
            setVisitedStopIds(new Set());
            navigateTo(SCREENS.LANDING);
          }}
        />
      )}

      {/* 7. Operator / POI screens (lazy-loaded with the driver tools) */}
      <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
        {screen === SCREENS.DRIVER_WORKSPACE && <DriverWorkspace onBack={()=>navigateTo(SCREENS.LANDING)} onTours={()=>navigateTo(SCREENS.OPERATOR_BUILDER)} onCatalogue={()=>navigateTo(SCREENS.POI_COLLECT)}/>}
        {screen === SCREENS.OPERATOR_BUILDER && (
          <OperatorTourBuilder
            onClose={() => navigateTo(SCREENS.LANDING)}
            onSwitchToReview={() => navigateTo(SCREENS.OPERATOR_REVIEW)}
            onOpenDriver={() => navigateTo(SCREENS.DRIVER_WORKSPACE)}
            onOpenMap={() => navigateTo(SCREENS.POI_MAP)}
            onOpenTour={(tourId) => navigateTo(SCREENS.WELCOME, { tourId })}
          />
        )}

        {screen === SCREENS.POI_MAP && (
          <PoiMapView
            onBack={() => navigateTo(SCREENS.LANDING)}
            onOpenCollect={() => navigateTo(SCREENS.POI_COLLECT)}
            onOpenOperator={() => navigateTo(SCREENS.OPERATOR_BUILDER)}
          />
        )}

        {screen === SCREENS.POI_COLLECT && (
          <PoiCollectView
            onBack={() => navigateTo(SCREENS.LANDING)}
            onOpenMap={() => navigateTo(SCREENS.POI_MAP)}
          />
        )}

        {screen === SCREENS.OPERATOR_REVIEW && (
          <OperatorReviewView
            onBackToBuilder={() => navigateTo(SCREENS.OPERATOR_BUILDER)}
            onClose={() => navigateTo(SCREENS.LANDING)}
          />
        )}
      </Suspense>

      {/* Modals & Drawers */}
      {showAsk && (
        <AskGuideModal
          currentStop={askStop || journeyState.currentStop}
          tour={activeTour}
          language={language}
          locationContext={!askStop && pos ? { currentStatus: journeyState.currentStatus } : null}
          onClose={() => setShowAsk(false)}
        />
      )}

      {showShare && (
        <PassengerShareModal
          currentStop={journeyState.currentStop}
          language={language}
          onClose={() => setShowShare(false)}
        />
      )}

      {showItinerary && (
        <TourDrawer
          tour={activeTour}
          allStopsWithState={journeyState.allStopsWithState}
          currentIndex={currentStopIndex}
          language={language}
          onClose={() => setShowItinerary(false)}
          onSelectStop={(idx) => setCurrentStopIndex(idx)}
          onSelectLanguage={setLanguage}
          onCompleteTour={() => {
            setShowItinerary(false);
            setScreen(SCREENS.COMPLETED);
          }}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
