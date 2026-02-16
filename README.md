# SkyLens

A clean, modern weather forecast app built with vanilla JavaScript. Search any city to get current conditions, a 5-day forecast, 12-hour hourly breakdown, and Wikipedia info about the location.

## Features

- **Current Weather** — Temperature, feels like, humidity, wind, pressure, visibility, and cloud cover
- **5-Day Forecast** — Daily high/low temps, conditions, humidity, wind, and rain probability
- **12-Hour Hourly Forecast** — Hour-by-hour temperature and conditions
- **Favorite Cities** — Save up to 5 cities with one-click refresh (persisted via IndexedDB)
- **Wikipedia Integration** — Automatically fetches city info from Wikipedia
- **Quick City Chips** — One-click access to popular cities (Tel Aviv, London, New York, Tokyo, Paris, Berlin)

## Tech Stack

- Vanilla HTML / CSS / JavaScript (no frameworks)
- [OpenWeatherMap API](https://openweathermap.org/) for weather data
- [Wikipedia API](https://www.mediawiki.org/wiki/API:Main_page) for city info
- IndexedDB for local favorites storage
- GitHub Pages for deployment

## Run Locally

1. Clone the repo:
   ```bash
   git clone https://github.com/dwolfpack/SkyLens.git
   cd SkyLens
