const SUPABASE_URL = "https://krhodnsyobodeaxywdtk.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable__vUcvilKYyxAkGJbQ3xprA_S2WOF9BW";

window.supabaseClient = window.createSupabaseClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  }
);