// Team Velocity Video Portal settings. The only file to change after deploying the Apps Script web app.
window.TVP_CONFIG = {
  // Apps Script: Deploy → New deployment → Web app → copy the URL ending in /exec.
  // Leave blank to preview the page locally (nothing uploads).
  backendUrl: 'https://script.google.com/macros/s/AKfycbzmFNAKn_0P3qoRp3OKeRt1klaMkkAMihaRpqs_Xl6bPyhVEEzDWVpqCkCWeK74-D1B_g/exec',

  // Recording quality: up to 1080p at about 2.5 Mbps (roughly 19 MB per minute).
  videoBitsPerSecond: 2500000,
  audioBitsPerSecond: 128000,
};
