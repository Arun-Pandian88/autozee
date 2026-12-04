import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createMockSupabaseClient } from '../supabase/mock-client'

// Lazy, shared service-role client for automation engine work.
// Mirrors the pattern used by the webhook handler
// (src/app/api/whatsapp/webhook/route.ts).
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (process.env.DEV_BYPASS_AUTH === 'true' || process.env.NEXT_PUBLIC_DEV_BYPASS_AUTH === 'true') {
    return createMockSupabaseClient()
  }

  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _adminClient
}
