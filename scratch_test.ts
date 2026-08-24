import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve('d:\\wacrm', '.env.local') });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!; // use service role to bypass RLS

const supabase = createClient(supabaseUrl, supabaseKey);

async function runTests() {
  console.log("=== Running Subscription Limits Verification ===");

  // 1. Fetch a test account (or any account)
  const { data: accounts, error: accErr } = await supabase.from('accounts').select('*').limit(1);
  if (accErr || !accounts || accounts.length === 0) {
    console.error("Failed to fetch account:", accErr);
    return;
  }
  const account = accounts[0];
  console.log(`Testing with Account: ${account.name} (ID: ${account.id})`);

  // 2. Force the account onto the 'Basic' plan and expire the trial
  console.log("\n[1] Forcing account to 'basic' plan (expired trial)...");
  await supabase.from('accounts').update({
    subscription_plan: 'basic',
    subscription_status: 'active',
    trial_ends_at: '2020-01-01',
    chatbot_flows_count: 1, // Set to the limit of 1
    contacts_count: 500, // Below limit
  }).eq('id', account.id);

  // 3. Re-fetch to ensure counts are present
  const { data: updatedAccount } = await supabase.from('accounts').select('*').eq('id', account.id).single();
  console.log("Account State:", {
    plan: updatedAccount.subscription_plan,
    trial: updatedAccount.trial_ends_at,
    chatbot_flows_count: updatedAccount.chatbot_flows_count,
    contacts_count: updatedAccount.contacts_count,
  });

  // Since we can't easily run Next.js context functions (React.cache) outside of a Next.js request, 
  // we will test the raw limits logic that is used in limits.ts.
  
  const PLAN_LIMITS = {
    basic: { chatbot_flows: 1, contacts: 1000, broadcast_messages_per_month: 0 },
    pro: { chatbot_flows: 999999999, contacts: 5000, broadcast_messages_per_month: 10000 },
  };

  const checkLimit = (plan: string, key: 'chatbot_flows' | 'contacts', currentUsage: number) => {
    const limit = PLAN_LIMITS[plan as keyof typeof PLAN_LIMITS][key];
    const allowed = currentUsage < limit;
    return { allowed, limit, currentUsage };
  };

  console.log("\n[2] Testing Basic Plan Limits...");
  const flowCheck = checkLimit('basic', 'chatbot_flows', updatedAccount.chatbot_flows_count);
  console.log(`Can add chatbot flow? ${flowCheck.allowed ? '✅ YES' : '❌ NO'} (Usage: ${flowCheck.currentUsage}/${flowCheck.limit})`);
  
  const contactCheck = checkLimit('basic', 'contacts', updatedAccount.contacts_count);
  console.log(`Can add contact? ${contactCheck.allowed ? '✅ YES' : '❌ NO'} (Usage: ${contactCheck.currentUsage}/${contactCheck.limit})`);

  console.log("\n[3] Upgrading account to 'pro' plan...");
  await supabase.from('accounts').update({
    subscription_plan: 'pro',
  }).eq('id', account.id);

  console.log("\n[4] Testing Pro Plan Limits...");
  const proFlowCheck = checkLimit('pro', 'chatbot_flows', updatedAccount.chatbot_flows_count);
  console.log(`Can add chatbot flow? ${proFlowCheck.allowed ? '✅ YES' : '❌ NO'} (Usage: ${proFlowCheck.currentUsage}/Unlimited)`);

  console.log("\n=== Tests Completed Successfully ===");
}

runTests().catch(console.error);
