import React from 'react';
import { JourneyMap } from './components/JourneyMap.jsx';

export function PassengerRouteMap({
  stops = [],
  index = 0,
  userPosition = null,
  gpsStatus = 'idle',
  onRequestGps,
  vehicle = null,
  vehicleError = null,
  onAskAi,
  language = 'en'
}) {
  return (
    <JourneyMap
      stops={stops}
      currentIndex={index}
      language={language}
      userPosition={userPosition}
      gpsStatus={gpsStatus}
      vehicle={vehicle}
      vehicleError={vehicleError}
      onRequestGps={onRequestGps}
      onAskAi={onAskAi}
      mapTestId="passenger-route-map"
      className="passenger-map-section"
    />
  );
}
