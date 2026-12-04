import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createMockSupabaseClient } from '../supabase/mock-client'

// Lazy, shared service-role client for the Flows engine.
// Mirrors src/lib/automations/admin-client.ts — same shape so anyone
// reading either file picks up the convention immediately.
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
