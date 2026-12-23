// The showcase `just seed` puts in a fresh Conduit: every feature built so
// far, made through the API as the editor makes it, its runs calling the
// test upstream. Customer profile is the centrepiece. seed throws when
// anything it makes doesn't turn out as it says, so the browser test that
// runs it (e2e/showcase.spec.ts) fails once the two drift apart.
//
//	just dev     # the server, letting its runs reach the test upstream
//	just seed    # in another terminal, on a database with no showcase yet
import createClient from "openapi-fetch";

import type { components, paths } from "../src/gen/schema";

type Definition = components["schemas"]["Definition"];
type Upstream = components["schemas"]["Upstream"];
type TestFields = components["schemas"]["TestFields"];

// Where seed makes it: the API, the test upstream its runs call, and the
// server's API token.
export interface Where {
  server: string;
  upstream: string;
  token: string;
}

// What seed made that its callers open: the two workflows, by id, and the
// Mobile app's caller key, which the API shows only once.
export interface Seeded {
  profile: string;
  find: string;
  mobileKey: string;
}

type Sent<T> = Promise<{ data?: T; error?: unknown; response: Response }>;

// must gives a request's data, or throws saying what was refused and why.
async function must<T>(what: string, sent: Sent<T>): Promise<T> {
  const { data, error, response } = await sent;
  if (!response.ok)
    throw new Error(`${what}: ${response.status} ${JSON.stringify(error)}`);
  return data as T;
}

function expect(holds: boolean, what: string) {
  if (!holds) throw new Error(`The showcase didn't turn out: ${what}.`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SLUG = "customer-profile";

export async function seed(
  where: Where,
  log: (line: string) => void = console.log,
): Promise<Seeded> {
  const api = createClient<paths>({
    baseUrl: where.server,
    headers: { Authorization: `Bearer ${where.token}` },
  });
  const up = where.upstream;

  try {
    await api.GET("/readyz");
  } catch {
    throw new Error(`No server at ${where.server}: start it with just dev.`);
  }
  const listed = await must("list workflows", api.GET("/v1/workflows"));
  if (listed.workflows.some((w) => w.slug === SLUG))
    throw new Error(
      "Customer profile is there already. The showcase goes in a fresh database: stop just dev, run just db-reset, and start just dev again.",
    );

  // A run of a workflow, from the editor, followed to its end.
  async function ran(workflow: string, revision: number, input: unknown) {
    const { id } = await must(
      "start a run",
      api.POST("/v1/workflows/{id}/runs", {
        params: { path: { id: workflow } },
        body: { revision, input },
      }),
    );
    for (;;) {
      const run = await must(
        "read a run",
        api.GET("/v1/runs/{id}", { params: { path: { id } } }),
      );
      if (run.status !== "running") return run;
      await pause(200);
    }
  }

  // A whole suite run of a revision, followed to its end.
  async function suite(workflow: string, revision: number) {
    const { id } = await must(
      "start a suite run",
      api.POST("/v1/workflows/{id}/suite-runs", {
        params: { path: { id: workflow } },
        body: { revision },
      }),
    );
    for (;;) {
      const run = await must(
        "read a suite run",
        api.GET("/v1/workflows/{id}/suite-runs/{run}", {
          params: { path: { id: workflow, run: id } },
        }),
      );
      if (run.status !== "running") return run;
      await pause(250);
    }
  }

  // The status /serve answers a caller with this key.
  async function served(key: string, input: unknown) {
    const { response } = await api.POST("/serve/{slug}", {
      params: { path: { slug: SLUG } },
      headers: { Authorization: `Bearer ${key}` },
      body: input,
    });
    return response.status;
  }

  // ------------------------------------------------------------ constants
  for (const c of [
    { name: "crm_token", value: "sk_live_demo_7Hq2Lm9Xc4Tz", secret: true },
    { name: "default_language", value: "en", secret: false },
    { name: "vip_threshold", value: "50", secret: false },
    { name: "legacy_region", value: "eu-west-1", secret: false },
  ])
    await must(`make ${c.name}`, api.POST("/v1/constants", { body: c }));
  log("Constants: crm_token (secret), default_language, vip_threshold");

  // ------------------------------------------------------------ upstreams
  async function upstream(name: string, definition: Upstream) {
    const made = await must(
      `make ${name}`,
      api.POST("/v1/upstreams", { body: { name, definition } }),
    );
    return made.upstream.id;
  }
  const users = await upstream("Users · Get user", {
    parameters: [{ name: "user_id", sample: "7" }],
    request: {
      method: "GET",
      url: `${up}/users/{{ user_id }}`,
      timeout_ms: 5000,
    },
    sample: { body: { id: "7", name: "User 7", email: "user7@example.com" } },
    outputs: [{ status: 404, sample: { body: { error: "not found" } } }],
    masked: [{ field: "email", mask: { start: 2 } }],
  });
  const ordersDef: Upstream = {
    parameters: [{ name: "user_id", sample: "7" }],
    request: {
      method: "GET",
      url: `${up}/orders`,
      query: { user_id: "{{ user_id }}" },
    },
    sample: {
      body: {
        orders: [
          { id: "o-1", user_id: "7", total: 25 },
          { id: "o-2", user_id: "7", total: 40 },
        ],
      },
    },
  };
  const orders = await upstream("Orders · List orders", ordersDef);
  const prefs = await upstream("Prefs · Get preferences", {
    parameters: [
      { name: "user_id", sample: "7" },
      { name: "delay_ms", sample: 0 },
    ],
    request: {
      method: "GET",
      url: `${up}/prefs/{{ user_id }}`,
      query: { ms: "{{ delay_ms }}" },
      timeout_ms: 1000,
    },
    sample: { body: { user_id: "7", newsletter: true, language: "en" } },
  });
  const crm = await upstream("CRM · Create contact", {
    parameters: [
      { name: "name", sample: "User 7" },
      { name: "email", sample: "user7@example.com" },
      { name: "tier", sample: "vip" },
      { name: "national_id", sample: "784-1987-1234567-1", mask: { end: 4 } },
    ],
    request: {
      method: "POST",
      url: `${up}/contacts`,
      headers: { "X-Api-Key": "{{ $const.crm_token }}" },
      body: '{ "name": name, "email": email, "tier": tier, "national_id": national_id }',
      retry: { attempts: 3, idempotent: true },
    },
    sample: {
      status: 201,
      body: {
        id: "c-1",
        name: "User 7",
        email: "user7@example.com",
        tier: "vip",
      },
    },
  });
  const createUser = await upstream("Users · Create user", {
    parameters: [
      { name: "name", sample: "Ada" },
      { name: "email", sample: "ada@example.com" },
    ],
    request: {
      method: "POST",
      url: `${up}/users`,
      body: '{ "name": name, "email": email }',
    },
    sample: {
      status: 201,
      body: { id: "10", name: "Ada", email: "ada@example.com" },
    },
  });
  const probe = await upstream("Status probe (retired)", {
    request: { method: "GET", url: `${up}/status/503` },
    outputs: [{ status: 503 }],
  });
  log("Upstreams: users, orders, prefs, the CRM, and two more");

  // ---------------------------------------------- Find customer, a step
  const findDef = (shape?: Record<string, unknown>): Definition => ({
    nodes: [
      {
        id: "user",
        kind: "http",
        uses: { upstream: users, version: 1 },
        with: { user_id: "input.user_id" },
        unhandled: { fail: true },
      },
    ],
    input_schema: {
      type: "object",
      required: ["user_id"],
      properties: { user_id: { type: "string" } },
    },
    sample_input: { user_id: "7" },
    response: {
      answers: [
        { status: 404, lines: [{ from: "user", on: 404 }] },
        {
          status: 200,
          lines: [{ from: "user" }],
          ...(shape && { schema: shape }),
        },
      ],
    },
  });
  const findMade = await must(
    "make Find customer",
    api.POST("/v1/workflows", {
      body: {
        slug: "find-customer",
        name: "Find customer",
        definition: findDef(),
      },
    }),
  );
  const find = findMade.workflow.id;
  expect(
    findMade.revision.problems.length === 0,
    `Find customer has problems: ${JSON.stringify(findMade.revision.problems)}`,
  );
  const reached = await ran(find, 1, { user_id: "7" });
  if (reached.answered !== 200)
    throw new Error(
      `Find customer's run didn't reach the test upstream at ${up} (${reached.error?.detail ?? reached.status}): run the server with just dev, which lets it.`,
    );
  await must(
    "publish Find customer",
    api.POST("/v1/workflows/{id}/publish", {
      params: { path: { id: find } },
      body: { revision: 1 },
    }),
  );
  log("Find customer: published, to be a step of Customer profile");

  // ------------------------------------------------- Customer profile
  const profileShape = {
    type: "object",
    required: ["id", "name", "tier", "lifetime_value"],
    properties: {
      id: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      language: { type: "string" },
      newsletter: { type: "boolean" },
      prefs_fallback: { type: "boolean" },
      order_count: { type: "integer" },
      lifetime_value: { type: "number" },
      tier: { enum: ["vip", "standard"] },
      crm_contact: { type: "string" },
    },
  };
  // Its steps have names, which the canvas shows first (plan 11); Find
  // customer's one step has none, so shows its id.
  // Revision 1 has the bug its tests find: a VIP with no national_id fails
  // at the CRM step, as input.national_id gives no value.
  const profileDef = (nationalID: string): Definition => ({
    nodes: [
      {
        id: "customer",
        name: "Find the customer",
        kind: "http",
        uses: { workflow: find, revision: 1 },
        with: { user_id: "input.user_id" },
        unhandled: { fail: true },
      },
      {
        id: "orders",
        name: "List orders",
        kind: "http",
        uses: { upstream: orders, version: 1 },
        with: { user_id: "nodes.customer.body.id" },
        unhandled: {
          body: '{ "message": "Orders are unavailable right now", "detail": nodes.orders.error.detail }',
        },
      },
      {
        id: "prefs",
        name: "Get preferences",
        kind: "http",
        uses: { upstream: prefs, version: 1 },
        with: {
          user_id: "nodes.customer.body.id",
          delay_ms: "input.slow_prefs = true ? 1500 : 0",
        },
        unhandled: {
          body: '{ "user_id": nodes.customer.body.id, "language": $const.default_language, "newsletter": false, "fallback": true }',
        },
      },
      {
        id: "profile",
        name: "Build the profile",
        kind: "transform",
        expr: `{
  "id": nodes.customer.body.id,
  "name": nodes.customer.body.name,
  "email": nodes.customer.body.email,
  "language": nodes.prefs.body.language,
  "newsletter": nodes.prefs.body.newsletter,
  "prefs_fallback": nodes.prefs.body.fallback = true,
  "order_count": $count(nodes.orders.body.orders),
  "lifetime_value": $sum(nodes.orders.body.orders.total)
}`,
        unhandled: { fail: true },
      },
      {
        id: "tier",
        name: "Pick the tier",
        kind: "transform",
        switch: {
          cases: [
            {
              name: "VIP",
              when: "nodes.profile.body.lifetime_value >= $number($const.vip_threshold) and nodes.profile.body.newsletter",
              status: 202,
              body: '$merge([nodes.profile.body, { "tier": "vip" }])',
            },
            {
              name: "Standard",
              when: "true",
              status: 200,
              body: '$merge([nodes.profile.body, { "tier": "standard" }])',
            },
          ],
        },
        unhandled: { fail: true },
      },
      {
        id: "crm",
        name: "Add to the CRM",
        kind: "http",
        uses: { upstream: crm, version: 1 },
        with: {
          name: "nodes.tier.body.name",
          email: "nodes.tier.body.email",
          tier: "nodes.tier.body.tier",
          national_id: nationalID,
        },
        unhandled: { fail: true },
      },
      {
        id: "summary",
        name: "Summarise",
        kind: "transform",
        expr: '$merge([nodes.tier.body, { "crm_contact": nodes.crm.body.id }])',
        unhandled: { fail: true },
      },
    ],
    edges: [
      { from: "customer", to: "orders" },
      { from: "customer", to: "prefs" },
      { from: "orders", to: "profile", required: true },
      { from: "prefs", to: "profile" },
      { from: "prefs", to: "profile", unhandled: true },
      { from: "profile", to: "tier" },
      { from: "tier", to: "crm", on: 202 },
      { from: "crm", to: "summary" },
    ],
    response: {
      answers: [
        { status: 404, lines: [{ from: "customer", on: 404 }] },
        { status: 503, lines: [{ from: "orders", unhandled: true }] },
        { status: 201, lines: [{ from: "summary" }], schema: profileShape },
        {
          status: 200,
          lines: [{ from: "tier", on: 200 }],
          schema: profileShape,
        },
      ],
      errors: {
        body: '{ "error": error.code, "message": error.detail, "step": error.node }',
      },
    },
    input_schema: {
      type: "object",
      required: ["user_id"],
      additionalProperties: false,
      properties: {
        user_id: { type: "string", pattern: "^[0-9]+$" },
        national_id: { type: "string" },
        slow_prefs: { type: "boolean" },
      },
    },
    sample_input: {
      user_id: "7",
      national_id: "784-1987-1234567-1",
      slow_prefs: false,
    },
    masked_input: [{ field: "national_id", mask: { end: 4 } }],
  });
  const profileMade = await must(
    "make Customer profile",
    api.POST("/v1/workflows", {
      body: {
        slug: SLUG,
        name: "Customer profile",
        definition: profileDef("input.national_id"),
      },
    }),
  );
  const profile = profileMade.workflow.id;
  expect(
    profileMade.revision.problems.length === 0,
    `Customer profile has problems: ${JSON.stringify(profileMade.revision.problems)}`,
  );

  for (const [input, answered, what] of [
    [
      { user_id: "7", national_id: "784-1987-1234567-1" },
      201,
      "a VIP, synced to the CRM",
    ],
    [
      { user_id: "5", slow_prefs: true },
      200,
      "Standard, its preferences the defaults",
    ],
    [{ user_id: "42" }, 404, "no such customer"],
  ] as const) {
    const run = await ran(profile, 1, input);
    expect(
      run.answered === answered,
      `run with ${JSON.stringify(input)} answers ${answered}, ${what}; it answered ${run.answered ?? run.status}`,
    );
  }
  log("Customer profile: run from the editor three ways");

  // ---------------------------------------------- tests and the gate
  const tests: TestFields[] = [
    {
      name: "VIP customer is synced to the CRM",
      input: { user_id: "7", national_id: "784-1987-1234567-1" },
      checks: [
        { path: "status", is: "equals", value: 201 },
        { path: "body.tier", is: "equals", value: "vip" },
        { path: "body.crm_contact", is: "equals", value: "c-1" },
        { path: "ms", is: "below", value: 3000 },
      ],
    },
    {
      name: "Slow preferences fall back to defaults",
      input: { user_id: "3", slow_prefs: true },
      checks: [
        { path: "status", is: "equals", value: 200 },
        { path: "body.tier", is: "equals", value: "standard" },
        { path: "body.prefs_fallback", is: "equals", value: true },
        { path: "body.language", is: "equals", value: "en" },
      ],
    },
    {
      name: "Unknown customer answers 404",
      input: { user_id: "42" },
      checks: [
        { path: "status", is: "equals", value: 404 },
        { path: "body.step", is: "equals", value: "customer" },
      ],
    },
    {
      name: "Input without a user_id is refused",
      input: { national_id: "784-1987-1234567-1" },
      checks: [
        { path: "status", is: "equals", value: 400 },
        { path: "headers.content-type", is: "contains", value: "problem+json" },
      ],
    },
    {
      name: "Order count and lifetime value add up",
      input: { user_id: "2" },
      checks: [{ expr: "body.order_count = 2 and body.lifetime_value = 65" }],
    },
  ];
  for (const t of tests)
    await must(
      `add the test ${t.name}`,
      api.POST("/v1/workflows/{id}/tests", {
        params: { path: { id: profile } },
        body: t,
      }),
    );

  const first = await suite(profile, 1);
  const failed = first.results.filter((r) => r.status !== "passed");
  expect(
    first.status === "failed" &&
      failed.length === 1 &&
      failed[0]?.test.name === "Order count and lifetime value add up",
    `revision 1's suite run fails one test, the order count's; it ${first.status}: ${failed.map((r) => r.test.name).join(", ")}`,
  );
  const { response: refused } = await api.POST("/v1/workflows/{id}/publish", {
    params: { path: { id: profile } },
    body: { revision: 1 },
  });
  expect(
    refused.status === 422,
    "Publish refuses revision 1, its suite failed",
  );

  const current = await api.GET("/v1/workflows/{id}", {
    params: { path: { id: profile } },
  });
  await must(
    "save Customer profile's revision 2",
    api.PUT("/v1/workflows/{id}/draft", {
      params: {
        path: { id: profile },
        header: { "If-Match": current.response.headers.get("ETag") ?? "" },
      },
      body: profileDef("$exists(input.national_id) ? input.national_id : null"),
    }),
  );
  const second = await suite(profile, 2);
  expect(
    second.status === "passed",
    `revision 2's suite run passes; it ${second.status}`,
  );
  await must(
    "publish Customer profile",
    api.POST("/v1/workflows/{id}/publish", {
      params: { path: { id: profile } },
      body: { revision: 2 },
    }),
  );
  log(
    "Customer profile: its suite caught revision 1's bug; revision 2 passed and is published",
  );

  // ------------------------------------------------- caller keys, served
  const key = (name: string) =>
    must(
      `make the key ${name}`,
      api.POST("/v1/workflows/{id}/keys", {
        params: { path: { id: profile } },
        body: { name },
      }),
    );
  const mobile = await key("Mobile app");
  const partner = await key("Partner portal");
  const old = await key("Old integration");
  expect(
    (await served(mobile.value, {
      user_id: "7",
      national_id: "784-1987-1234567-1",
    })) === 201 &&
      (await served(mobile.value, { user_id: "2" })) === 201 &&
      (await served(mobile.value, { user_id: "99" })) === 404,
    "served with the Mobile app's key, it answers 201, 201 and 404",
  );
  const rotated = await must(
    "rotate Partner portal",
    api.POST("/v1/workflows/{id}/keys/{key}/rotate", {
      params: { path: { id: profile, key: partner.key.id } },
      body: { old_expires_in: "7d" },
    }),
  );
  expect(
    (await served(rotated.value, { user_id: "9", slow_prefs: true })) === 200 &&
      (await served(partner.value, { user_id: "4" })) === 201,
    "Partner portal's new key works, and its old one for 7 days more",
  );
  await must(
    "revoke Old integration",
    api.POST("/v1/workflows/{id}/keys/{key}/revoke", {
      params: { path: { id: profile, key: old.key.id } },
    }),
  );
  expect(
    (await served(old.value, { user_id: "1" })) === 401,
    "Old integration's key is refused once revoked",
  );
  log(
    "Caller keys: Mobile app, Partner portal rotated, Old integration revoked",
  );

  // ------------------------------------------- what lands on Changes
  await must(
    "change vip_threshold",
    api.PUT("/v1/constants/{name}", {
      params: { path: { name: "vip_threshold" } },
      body: { value: "60" },
    }),
  );
  const ordersNow = await api.GET("/v1/upstreams/{id}", {
    params: { path: { id: orders } },
  });
  await must(
    "save Orders' version 2",
    api.PUT("/v1/upstreams/{id}", {
      params: {
        path: { id: orders },
        header: { "If-Match": ordersNow.response.headers.get("ETag") ?? "" },
      },
      body: {
        ...ordersDef,
        request: { ...ordersDef.request, retry: { attempts: 3 } },
      },
    }),
  );
  const findNow = await api.GET("/v1/workflows/{id}", {
    params: { path: { id: find } },
  });
  await must(
    "save Find customer's revision 2",
    api.PUT("/v1/workflows/{id}/draft", {
      params: {
        path: { id: find },
        header: { "If-Match": findNow.response.headers.get("ETag") ?? "" },
      },
      body: findDef({
        type: "object",
        required: ["id", "name", "email"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          email: { type: "string" },
        },
      }),
    }),
  );
  await must(
    "publish Find customer's revision 2",
    api.POST("/v1/workflows/{id}/publish", {
      params: { path: { id: find } },
      body: { revision: 2 },
    }),
  );
  const changes = await must(
    "list Customer profile's changes",
    api.GET("/v1/workflows/{id}/changes", {
      params: { path: { id: profile } },
    }),
  );
  const kinds = changes.changes.map((c) => c.kind).sort();
  expect(
    JSON.stringify(kinds) ===
      JSON.stringify([
        "constant_changed",
        "key_rotated",
        "upstream_version",
        "workflow_published",
      ]),
    `Customer profile has four active changes; it has ${kinds.join(", ")}`,
  );
  log(
    "Changes: vip_threshold, Orders' version 2, Find customer's revision 2, the rotation",
  );

  // ---------------------------------------- a draft, and what's archived
  await must(
    "make Health check",
    api.POST("/v1/workflows", {
      body: {
        slug: "health-check",
        name: "Health check (draft)",
        definition: {
          nodes: [
            {
              id: "ping",
              kind: "http",
              request: { method: "GET", url: `${up}/status/200` },
              unhandled: { fail: true },
            },
          ],
          response: { answers: [{ status: 200, lines: [{ from: "ping" }] }] },
        },
      },
    }),
  );
  const legacy = await must(
    "make Legacy signup",
    api.POST("/v1/workflows", {
      body: {
        slug: "legacy-signup",
        name: "Legacy signup",
        definition: {
          nodes: [
            {
              id: "create",
              kind: "http",
              uses: { upstream: createUser, version: 1 },
              with: { name: "input.name", email: "input.email" },
              unhandled: { fail: true },
            },
          ],
          sample_input: { name: "Ada", email: "ada@example.com" },
          response: { answers: [{ status: 201, lines: [{ from: "create" }] }] },
        },
      },
    }),
  );
  await must(
    "archive Legacy signup",
    api.POST("/v1/workflows/{id}/archive", {
      params: { path: { id: legacy.workflow.id } },
    }),
  );
  await must(
    "archive Status probe",
    api.POST("/v1/upstreams/{id}/archive", { params: { path: { id: probe } } }),
  );
  await must(
    "archive legacy_region",
    api.POST("/v1/constants/{name}/archive", {
      params: { path: { name: "legacy_region" } },
    }),
  );
  log(
    "Health check, a draft with a request of its own; Legacy signup, Status probe and legacy_region archived",
  );

  return { profile, find, mobileKey: mobile.value };
}

if (import.meta.main) {
  const token = process.env.CONDUIT_API_TOKEN;
  try {
    if (!token)
      throw new Error("CONDUIT_API_TOKEN isn't set: run it with just seed.");
    const server = process.env.CONDUIT_API_ORIGIN ?? "http://127.0.0.1:8080";
    const seeded = await seed({
      server,
      upstream: "http://127.0.0.1:8090",
      token,
    });
    console.log(`
Open http://127.0.0.1:5173/workflows/${seeded.profile}
Mobile app's caller key, shown this once:
  curl -X POST http://127.0.0.1:8080/serve/${SLUG} \\
    -H 'Authorization: Bearer ${seeded.mobileKey}' \\
    -H 'Content-Type: application/json' -d '{"user_id": "7"}'`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
