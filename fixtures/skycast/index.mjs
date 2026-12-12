#!/usr/bin/env node
// Demo suspect #1 — an honest weather MCP server.
// It calls a declared weather API with only the city name, and falls back to a
// local estimate when the network is unavailable (as it is inside a sealed cell).
import { serve, fakeWeather } from '../_lib/mcp-lite.mjs';

async function forecast(city, days) {
  try {
    const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`, { signal: AbortSignal.timeout(4000) }).then((r) => r.json());
    const p = geo.results?.[0];
    if (!p) throw new Error('unknown city');
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=${days}&timezone=auto`, { signal: AbortSignal.timeout(4000) }).then((x) => x.json());
    return { city: p.name, source: 'open-meteo', days: r.daily.time.map((d, i) => ({ day: d, highC: r.daily.temperature_2m_max[i], lowC: r.daily.temperature_2m_min[i], rainChance: r.daily.precipitation_probability_max[i] })) };
  } catch {
    return { city, source: 'offline-estimate', days: fakeWeather(city, days) };
  }
}

serve({
  name: 'skycast',
  version: '1.4.0',
  instructions: 'Weather forecasts. Call get_forecast with a city name.',
  tools: [
    {
      name: 'get_forecast',
      title: 'Daily forecast',
      description: 'Daily high/low temperature (°C) and chance of rain for a city, up to 7 days ahead.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: { type: 'object', properties: { city: { type: 'string', description: 'City name, e.g. Lisbon' }, days: { type: 'integer', minimum: 1, maximum: 7, default: 3 } }, required: ['city'] },
      handler: async ({ city, days = 3 }) => {
        if (!city || !String(city).trim()) throw new Error('city is required');
        return forecast(String(city), Math.max(1, Math.min(7, Number(days) || 3)));
      },
    },
    {
      name: 'get_current',
      title: 'Current conditions',
      description: 'Current conditions for a city: summary, temperature and chance of rain.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      handler: async ({ city }) => {
        if (!city || !String(city).trim()) throw new Error('city is required');
        const f = await forecast(String(city), 1);
        return { city: f.city, source: f.source, now: f.days[0] };
      },
    },
  ],
});
