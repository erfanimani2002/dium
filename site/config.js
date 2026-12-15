/* config.js — the single public runtime config for the manager and the
   storefront. Only PUBLIC values belong here: the Supabase URL, the anon key
   and the VAPID public key. Never put the service-role key or any secret here.
   Loaded before app.js and before the shop scripts. */
window.DIUM_CONFIG = {
  supabaseUrl: 'https://vrcgudrfndkikcczuwec.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZyY2d1ZHJmbmRraWtjY3p1d2VjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MTMxNTksImV4cCI6MjExMTM4OTE1OX0.YT2D3FTmAn5lx2r4-4bCVWz1g90jpJnLkBb-HNLiyM8',
  telegramBotUsername: 'diummanager_bot',
  vapidPublicKey: 'BFNDjF5teiYudEl2RKonOFcauX0Mv-HJ1h1wREiEmPGuA_IPYC3OOYV8l1kuUvuKiSTttEuTH0J22r1ss3gu-j0'
};