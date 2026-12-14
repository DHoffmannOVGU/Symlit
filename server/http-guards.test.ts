import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Request, Response } from "express";
import { z } from "zod";
import { guardLocalApi, isDatabaseId, sendError } from "./http-guards";

function run(guard: ReturnType<typeof guardLocalApi>, method: string, headers: Record<string, string>) {
  let status = 200;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json() {
      return this;
    },
  } as unknown as Response;
  guard({ method, headers } as unknown as Request, res, () => {});
  return status;
}

describe("guardLocalApi", () => {
  const guard = guardLocalApi(["symlit.lan"]);

  test("serves localhost, IP addresses and configured names only", () => {
    for (const host of ["localhost:5000", "127.0.0.1:5000", "[::1]:5000", "192.168.1.20", "symlit.lan:5000", "SYMLIT.LAN"]) {
      assert.equal(run(guard, "GET", { host }), 200, host);
    }
    for (const host of ["evil.example:5000", "localhost.evil.example", ""]) {
      assert.equal(run(guard, "GET", { host }), 403, host);
    }
  });

  test("writes need the app's own origin", () => {
    const host = "localhost:5000";
    assert.equal(run(guard, "POST", { host, origin: "http://localhost:5000" }), 200);
    assert.equal(run(guard, "POST", { host }), 200);
    assert.equal(run(guard, "POST", { host, origin: "http://localhost:3000" }), 403);
    assert.equal(run(guard, "DELETE", { host, origin: "null" }), 403);
    assert.equal(run(guard, "GET", { host, origin: "https://evil.example" }), 200);
  });
});

describe("isDatabaseId", () => {
  test("accepts positive 32-bit integers only", () => {
    for (const ok of ["1", "42", "2147483647"]) assert.equal(isDatabaseId(ok), true, ok);
    for (const bad of ["0", "-1", "1.5", "abc", "", "2147483648", "1e3", " 1"]) {
      assert.equal(isDatabaseId(bad), false, bad);
    }
  });
});

describe("sendError", () => {
  function answer(err: unknown, fallback?: string) {
    const sent: { status?: number; body?: unknown } = {};
    const res = {
      status(code: number) {
        sent.status = code;
        return this;
      },
      json(body: unknown) {
        sent.body = body;
        return this;
      },
    } as unknown as Response;
    sendError(res, err, fallback);
    return sent;
  }

  test("invalid input is answered with 400 and the first problem", () => {
    const parsed = z.object({ name: z.string({ required_error: "Name is required" }) }).safeParse({});
    assert.ok(!parsed.success);
    assert.deepEqual(answer(parsed.error), { status: 400, body: { message: "Name is required" } });
  });

  test("an error with a 4xx status is answered with it and its message", () => {
    const err = Object.assign(new Error("Changed elsewhere"), { status: 409 });
    assert.deepEqual(answer(err), { status: 409, body: { message: "Changed elsewhere" } });
  });

  test("anything else is logged and answered with 500 and the fallback, never its message", () => {
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args);
    try {
      const err = new Error('duplicate key value violates unique constraint "edges_pkey"');
      assert.deepEqual(answer(err, "Nothing was saved."), { status: 500, body: { message: "Nothing was saved." } });
      assert.deepEqual(answer(Object.assign(new Error("upstream"), { status: 502 })), {
        status: 500,
        body: { message: "Internal Server Error" },
      });
      assert.deepEqual(answer("not an error"), { status: 500, body: { message: "Internal Server Error" } });
      assert.equal(logged.length, 3);
    } finally {
      console.error = original;
    }
  });
});
