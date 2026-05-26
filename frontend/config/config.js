// ── Application Configuration ──
var CONFIG = {
  // Set USE_BACKEND=true and API_BASE_URL to your FastAPI server when the
  // SaaS backend is running. Leave USE_BACKEND=false to read from data.json.
  USE_BACKEND:       true,
  API_BASE_URL:      'http://localhost:8002',

  DATA_URL:          './data/data.json',
  ADMIN_SESSION_KEY: 'iha_admin_session',
  ADMIN_USER:        'Admin',
  APP_TITLE:         'AWS Infrastructure — IHA · India · USA',

  ACCOUNTS: ['IHA', 'India', 'USA', 'Woofly'],

  MONTHS: [
    'January','February','March','April','May','June',
    'July','August','September','October','November','December'
  ],

  ACCT_CFG: {
    IHA:    { color: '#5b21b6', bg: '#ede9fe', emoji: '🟣' },
    India:  { color: '#92400e', bg: '#fef3c7', emoji: '🟡' },
    USA:    { color: '#1d4ed8', bg: '#dbeafe', emoji: '🔵' },
    Woofly: { color: '#065f46', bg: '#d1fae5', emoji: '🟢' }
  }
};
