const { createClient } = require("@supabase/supabase-js");

function createSupabaseClient() {

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;

    if (!url || !key) {
        throw new Error("Supabase is not configured");
    }

    return createClient(url, key, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
            detectSessionInUrl: false
        }
    });
}

module.exports = createSupabaseClient;