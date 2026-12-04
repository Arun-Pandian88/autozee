// ============================================================
// Mock Supabase Client for Local Dev Preview
// Used when DEV_BYPASS_AUTH=true to eliminate ENOTFOUND errors
// and allow complete UI/feature testing without live Supabase.
// ============================================================

export const mockUser = {
  id: "dev-user-id",
  email: "dev@example.com",
  app_metadata: {},
  user_metadata: { full_name: "Demo Admin" },
  aud: "authenticated",
  created_at: "2026-01-01T00:00:00Z",
};

export const mockProfile = {
  id: "dev-user-id",
  user_id: "dev-user-id",
  full_name: "Demo Admin",
  email: "dev@example.com",
  avatar_url: null,
  role: "admin",
  beta_features: [],
  account_id: "dev-account-id",
  account_role: "owner",
};

export const mockAccount = {
  id: "dev-account-id",
  name: "Autozee Workspace",
  default_currency: "INR",
};

const SAMPLE_DATA: Record<string, any[]> = {
  profiles: [mockProfile],
  accounts: [mockAccount],
  pipelines: [
    {
      id: "pipe-1",
      account_id: "dev-account-id",
      name: "Sales Pipeline",
      created_at: new Date().toISOString(),
    },
  ],
  pipeline_stages: [
    { id: "stage-1", pipeline_id: "pipe-1", name: "New Lead", order_index: 0 },
    { id: "stage-2", pipeline_id: "pipe-1", name: "Contacted", order_index: 1 },
    { id: "stage-3", pipeline_id: "pipe-1", name: "Proposal Sent", order_index: 2 },
    { id: "stage-4", pipeline_id: "pipe-1", name: "Closed Won", order_index: 3 },
  ],
  deals: [
    {
      id: "deal-1",
      account_id: "dev-account-id",
      pipeline_id: "pipe-1",
      stage_id: "stage-1",
      title: "Enterprise WhatsApp CRM Setup",
      value: 75000,
      currency: "INR",
      status: "open",
      created_at: new Date().toISOString(),
    },
  ],
  contacts: [
    {
      id: "contact-1",
      account_id: "dev-account-id",
      name: "Arun Pandian",
      phone: "+919876543210",
      email: "arun@example.com",
      tags: ["VIP", "Customer"],
      created_at: new Date().toISOString(),
    },
    {
      id: "contact-2",
      account_id: "dev-account-id",
      name: "Vignesh Kumar",
      phone: "+919812345678",
      email: "vignesh@example.com",
      tags: ["Lead"],
      created_at: new Date().toISOString(),
    },
  ],
  conversations: [
    {
      id: "conv-1",
      account_id: "dev-account-id",
      contact_id: "contact-1",
      status: "open",
      unread_count: 1,
      last_message_at: new Date().toISOString(),
      contact: {
        id: "contact-1",
        name: "Arun Pandian",
        phone: "+919876543210",
      },
    },
  ],
  messages: [
    {
      id: "msg-1",
      conversation_id: "conv-1",
      direction: "inbound",
      sender_name: "Arun Pandian",
      text: "Hello! We are interested in your WhatsApp CRM.",
      created_at: new Date().toISOString(),
    },
  ],
  flows: [
    {
      id: "flow-1",
      account_id: "dev-account-id",
      name: "Welcome Bot & Lead Qualifier",
      description: "Automatically greets new customers and collects requirements",
      status: "active",
      trigger_type: "keyword",
      trigger_config: { keywords: ["hi", "hello", "demo"] },
      execution_count: 24,
      last_executed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ],
  automations: [
    {
      id: "auto-1",
      account_id: "dev-account-id",
      name: "Auto-reply on first inbound message",
      status: "active",
      created_at: new Date().toISOString(),
    },
  ],
  broadcasts: [],
  templates: [],
  notifications: [],
};

class MockQueryBuilder implements PromiseLike<any> {
  private table: string;
  private isSingle = false;

  constructor(table: string) {
    this.table = table;
  }

  select(_columns = "*", _options?: any) {
    return this;
  }

  insert(values: any) {
    const list = SAMPLE_DATA[this.table] ?? [];
    const item = Array.isArray(values) ? values[0] : values;
    const newItem = { id: `mock-${Date.now()}`, ...item, created_at: new Date().toISOString() };
    list.push(newItem);
    SAMPLE_DATA[this.table] = list;
    return this;
  }

  update(values: any) {
    return this;
  }

  delete() {
    return this;
  }

  eq(_col: string, _val: any) {
    return this;
  }

  neq(_col: string, _val: any) {
    return this;
  }

  in(_col: string, _vals: any[]) {
    return this;
  }

  is(_col: string, _val: any) {
    return this;
  }

  order(_col: string, _opts?: any) {
    return this;
  }

  limit(_n: number) {
    return this;
  }

  range(_from: number, _to: number) {
    return this;
  }

  single() {
    this.isSingle = true;
    return this;
  }

  maybeSingle() {
    this.isSingle = true;
    return this;
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    _onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    const dataList = SAMPLE_DATA[this.table] ?? [];
    const result = {
      data: this.isSingle ? (dataList[0] ?? null) : dataList,
      error: null,
      count: dataList.length,
      status: 200,
      statusText: "OK",
    };
    return Promise.resolve(result).then(onfulfilled);
  }
}

export function createMockSupabaseClient() {
  return {
    auth: {
      async getUser() {
        return { data: { user: mockUser }, error: null };
      },
      async getSession() {
        return { data: { session: { user: mockUser, access_token: "mock-token" } }, error: null };
      },
      async signInWithPassword() {
        return { data: { user: mockUser, session: { access_token: "mock-token" } }, error: null };
      },
      async signOut() {
        return { error: null };
      },
      onAuthStateChange(cb: any) {
        cb("SIGNED_IN", { user: mockUser, access_token: "mock-token" });
        return {
          data: {
            subscription: {
              unsubscribe: () => {},
            },
          },
        };
      },
    },
    from(table: string) {
      return new MockQueryBuilder(table);
    },
    async rpc(funcName: string, _args?: any) {
      if (funcName === "touch_presence") {
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
    channel(_name: string) {
      const ch: any = {
        on() {
          return ch;
        },
        subscribe(cb?: any) {
          if (cb) cb("SUBSCRIBED");
          return ch;
        },
        async track() {
          return "ok";
        },
        async untrack() {
          return "ok";
        },
        unsubscribe() {},
      };
      return ch;
    },
    removeChannel() {},
    storage: {
      from(_bucket: string) {
        return {
          getPublicUrl(path: string) {
            return { data: { publicUrl: `/placeholder.png` } };
          },
          async upload() {
            return { data: { path: "mock-upload" }, error: null };
          },
        };
      },
    },
  } as any;
}
