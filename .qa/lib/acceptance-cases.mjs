export const cases = Object.freeze([
  {
    "id": "A1",
    "name": "driver signs in to MAIG Supabase staging"
  },
  {
    "id": "A2",
    "name": "driver imports the POI starter collection"
  },
  {
    "id": "A3",
    "name": "itinerary has at least three stops"
  },
  {
    "id": "A4",
    "name": "driver saves the draft to Supabase"
  },
  {
    "id": "A5",
    "name": "driver publishes the tour and gets a code + QR"
  },
  {
    "id": "A6",
    "name": "driver starts the passenger trip"
  },
  {
    "id": "B1",
    "name": "passenger opens the QR invite link and lands on the live trip"
  },
  {
    "id": "B2",
    "name": "passenger sees the correct itinerary (all three stops)"
  },
  {
    "id": "B3",
    "name": "passenger sees the current stop heading and story"
  },
  {
    "id": "B4",
    "name": "passenger live view advances when driver moves to next stop"
  },
  {
    "id": "B5",
    "name": "passenger departure view: map, pins, active stop"
  },
  {
    "id": "C1",
    "name": "tour code opens the published itinerary"
  },
  {
    "id": "C2",
    "name": "Start Your Journey \u2192 Start Live Tour reaches the Journey screen"
  },
  {
    "id": "C3",
    "name": "journey shows the active stop and the next stop"
  },
  {
    "id": "C4",
    "name": "passenger companion renders the route map, stop circles and active stop"
  },
  {
    "id": "C4b",
    "name": "GPS denied keeps the companion map readable and explains the state"
  },
  {
    "id": "C5",
    "name": "GPS granted adds the passenger position to the companion map"
  },
  {
    "id": "C6",
    "name": "main journey with GPS denied stays usable in manual mode"
  },
  {
    "id": "D1",
    "name": "Listen plays the current stop story through speech synthesis once"
  },
  {
    "id": "D2",
    "name": "mute (Pause audio) pauses playback"
  },
  {
    "id": "D3",
    "name": "language switch re-speaks in the new language"
  },
  {
    "id": "D4",
    "name": "stopping the trip cancels narration and clears the live view"
  },
  {
    "id": "E1",
    "name": "unauthenticated read of the departure document is denied"
  },
  {
    "id": "E2",
    "name": "unauthenticated read of driver departure pointer is denied"
  },
  {
    "id": "E3",
    "name": "unauthenticated read of the passenger route snapshot is denied"
  },
  {
    "id": "F1",
    "name": "ask about the current stop returns an answer tied to that stop"
  },
  {
    "id": "F2",
    "name": "follow-up question keeps the same stop context"
  },
  {
    "id": "F3",
    "name": "language switch changes the reply language"
  },
  {
    "id": "F4",
    "name": "AI answers are clearly labelled when they are a fallback"
  },
  {
    "id": "G1",
    "name": "manifest is served with display: standalone"
  },
  {
    "id": "G2",
    "name": "service worker registers"
  },
  {
    "id": "G3",
    "name": "reload while offline still renders the app shell"
  },
  {
    "id": "G4",
    "name": "no horizontal overflow at 360 px"
  },
  {
    "id": "G5",
    "name": "no horizontal overflow at 360 px on the passenger live view"
  },
  {
    "id": "H01",
    "name": "Invalid and expired credentials"
  },
  {
    "id": "H02",
    "name": "Session refresh and logout"
  },
  {
    "id": "H03",
    "name": "Cross-driver private data isolation"
  },
  {
    "id": "H04",
    "name": "Passenger cannot publish itinerary or GPS"
  },
  {
    "id": "H05",
    "name": "Invalid expired and revoked QR invitations"
  },
  {
    "id": "H06",
    "name": "Membership and agency isolation"
  },
  {
    "id": "H07",
    "name": "Real Cloudflare WebSocket connection"
  },
  {
    "id": "H08",
    "name": "Driver location reaches two passengers"
  },
  {
    "id": "H09",
    "name": "Duplicate stale and out-of-order location handling"
  },
  {
    "id": "H10",
    "name": "GPS denial and revocation"
  },
  {
    "id": "H11",
    "name": "Configured arrival radius"
  },
  {
    "id": "H12",
    "name": "GPS jitter and duplicate narration prevention"
  },
  {
    "id": "H13",
    "name": "Exactly-once exit-margin advancement"
  },
  {
    "id": "H14",
    "name": "WebSocket reconnect and state recovery"
  },
  {
    "id": "H15",
    "name": "Trip termination and location cleanup"
  },
  {
    "id": "H16",
    "name": "Live ask API JSON and content type"
  },
  {
    "id": "H17",
    "name": "Real AI provider and stop grounding"
  },
  {
    "id": "H18",
    "name": "Labelled provider-outage fallback"
  },
  {
    "id": "H19",
    "name": "Validation and rate limiting"
  },
  {
    "id": "H20",
    "name": "AI cross-session isolation"
  },
  {
    "id": "H21",
    "name": "VoiceStudio availability and zero paid voice use"
  },
  {
    "id": "H22",
    "name": "Offline itinerary with stale indication"
  },
  {
    "id": "H23",
    "name": "Correct state restoration after reconnect"
  },
  {
    "id": "H24",
    "name": "Offline driver action recovery"
  },
  {
    "id": "H25",
    "name": "Mobile touch keyboard and layout usability"
  },
  {
    "id": "H26",
    "name": "Fixture cleanup and no Firebase network requests"
  }
]);
