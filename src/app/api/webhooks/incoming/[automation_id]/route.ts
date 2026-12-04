import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { executeAutomation } from '@/lib/automations/engine';
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation';
import type { IncomingWebhookTriggerConfig, Automation } from '@/types';

function getPath(obj: Record<string, unknown>, path: string): unknown {
  if (!obj || !path) return undefined;
  return path.split('.').reduce((acc: any, part) => (acc ? acc[part] : undefined), obj);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ automation_id: string }> }
) {
  try {
    const { automation_id } = await params;

    const db = supabaseAdmin();
    const { data, error } = await db
      .from('automations')
      .select('*')
      .eq('id', automation_id)
      .eq('is_active', true)
      .maybeSingle();

    if (error) {
      console.error('[webhook/incoming] Failed to fetch automation:', error.message);
      return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Automation not found or inactive' },
        { status: 404 }
      );
    }

    const automation = data as Automation;
    if (automation.trigger_type !== 'incoming_webhook') {
      return NextResponse.json(
        { error: 'Automation is not configured for incoming webhooks' },
        { status: 400 }
      );
    }

    // Try to parse JSON body
    const bodyText = await request.text();
    let body: Record<string, unknown> = {};
    if (bodyText) {
      try {
        body = JSON.parse(bodyText);
      } catch (err) {
        console.warn(`[webhook/incoming] Could not parse JSON body for automation ${automation_id}`);
      }
    }

    const config = (automation.trigger_config || {}) as IncomingWebhookTriggerConfig;
    
    let contactId: string | undefined = undefined;
    let conversationId: string | undefined = undefined;

    // If a phone_path is configured, try to extract the phone number and resolve the contact
    if (config.phone_path) {
      const extractedPhone = getPath(body, config.phone_path);
      if (typeof extractedPhone === 'string' && extractedPhone.trim().length > 0) {
        try {
          const resolved = await resolveConversationByPhone(
            db,
            automation.account_id,
            extractedPhone,
            null
          );
          contactId = resolved.contactId;
          conversationId = resolved.conversationId;
        } catch (resolveErr) {
          console.error(`[webhook/incoming] Failed to resolve contact for phone ${extractedPhone}:`, resolveErr);
          // We can proceed without contactId, but most automation steps require one
        }
      } else {
        console.warn(`[webhook/incoming] Could not extract phone number from path '${config.phone_path}'`);
      }
    }

    // Execute the automation asynchronously (fire-and-forget) so we don't block the webhook sender
    executeAutomation(automation, {
      accountId: automation.account_id,
      triggerType: 'incoming_webhook',
      contactId,
      context: {
        conversation_id: conversationId,
        vars: body,
      },
    }).catch(err => {
      console.error(`[webhook/incoming] Execution failed for automation ${automation_id}:`, err);
    });

    return NextResponse.json({ success: true, message: 'Webhook received' });
  } catch (err) {
    console.error('[webhook/incoming] Unhandled error:', err);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
