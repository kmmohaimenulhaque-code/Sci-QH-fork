# Sci-QH Privacy Policy

Last updated: 14 December 2026

Sci-QH (Ayat & Science) is a free app by Muhaimenul Haque (MHA) that arranges Quran verses and hadith by science topic. Live app: https://sciqh.vercel.app

## Short version
No accounts. No ads. No tracking or analytics. Your reading, bookmarks, streaks, notes and collections stay on your device.

## Data stored on your device
The app stores your settings, language, bookmarks, reading progress, streaks, collections, custom map nodes and any offline content packs you download, in your browser or app storage (local storage and IndexedDB) on your own device. This data is not sent to us. Deleting the app data or clearing site data removes it. Exported `.qscience` files and share cards are created only when you choose to export or share them.

## Network requests the app makes
To fetch content and prayer times, the app contacts these services directly or through its own backend proxy:
- Quran Foundation Content API and Content Sync: Quranic text and translations. Credentials stay on the server and are never sent to your device.
- fawazahmed0/hadith-api via the jsDelivr CDN: hadith texts.
- Aladhan API: prayer times for the city or coordinates you choose.
- Open-Meteo geocoding: city search when you type a city name.
- ipwho.is: approximate location from your IP address, only to suggest prayer times; you can instead pick a city manually.
- Google Fonts: font files.

These services receive the technical information any web request carries, such as your IP address, under their own privacy policies. We do not receive or store that information.

## Camera and location
Camera access is requested only if you choose to scan a QR code, and scanning happens on your device; no images are uploaded. Location, if you grant it, is used only to calculate prayer times.

## Notifications
Prayer and reading notifications are scheduled locally on your device. There is no push server and no notification token is collected.

## Children
The app contains religious and educational content and collects no personal data from anyone, including children.

## Contact
Support and corrections: https://github.com/kmmohaimenulhaque-code/Sci-QH/issues
