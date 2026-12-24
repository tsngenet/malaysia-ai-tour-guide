# Kuala Lumpur passenger audio

Open `/#/operator/chester` in the route builder. Choose the original **MAIG-KL-Chester.zip**. The builder checks the archive digest and opens only the track list and the 13 playback copies. A renamed copy works. An edited or repacked ZIP will be rejected. Previewing requires no account. Removing the selection or closing the page clears the local preview.

Choose **Load 10 KL stops** to replace the unsaved itinerary, or keep the current itinerary. The visit times and arrival radii are adjustable starting estimates. Allow separately for travel and lunch. The template places lunch in the audio menu and leaves the restaurant to the driver.

## Private trip

Once the MAIG staging backend is configured, sign in, open **Passenger departure** and tick **Attach Chester**. Check the number of matched arrivals before starting. Manually selected recordings take priority. Repeated and unrecognised names require manual selection. Only the checked departure sends audio to the private trip. Neither the public itinerary nor the repository includes the recordings.

Passengers select Cantonese, then enable automatic narration for arrival playback. They can play the welcome, lunch reminder and farewell manually before the trip ends. The welcome mentions Batu Caves, so it is omitted when a different stop comes first. Use manual playback for walk-only sections if the vehicle stays parked. In particular, the square and clock tower are close together. Field-check pickup points, arrival radii and device playback before passenger use.

## Location references

These are landmark reference points, not passenger drop-off instructions. Batu Caves, Merdeka Square and Petronas Twin Towers use the app catalogue. Other reference points come from the following sources.

- [Istana Negara viewpoint, Kuala Lumpur City Hall](https://ppkl.dbkl.gov.my/wp-content/uploads/2024/01/MENGURUS-PERANCANGAN-BANDAR_JILID-1-BHG-1-BM-LR.pdf#page=105)
- [Masjid Negara, Federal Territories Mufti](https://www.muftiwp.gov.my/images/falak/rukyah/lintasan_matahari/JADUAL_LINTASAN_MATAHARI_2023-WPKL.pdf#page=10)
- [Kuala Lumpur railway station](https://en.wikipedia.org/wiki/Kuala_Lumpur_railway_station)
- [Petaling Street](https://www.malaysia-traveller.com/Petaling-Street.html)
- [Kwai Chai Hong, Mapcarta and OpenStreetMap contributors](https://mapcarta.com/W801320516)
- [Sultan Abdul Samad Building](https://www.malaysia-traveller.com/Sultan-Abdul-Samad-Building.html)
- [Menara Kuala Lumpur](https://www.latlong.net/place/kuala-lumpur-tower-kuala-lumpur-malaysia-22528.html)

## Verification

The integrated Pages branch runs the existing regression checks plus a disposable build with 13 synthetic tones. It tests matching, opt-in, arrival, language isolation, messages and trip cleanup. No private audio is used by CI.

For local playback verification with the private archive, build the staging app, set MAIG_CHESTER_ZIP to the original file outside the repository and CHROME_PATH to Chromium. Run `node .qa/chester-offline.mjs`. The browser goes offline before selecting the ZIP.
