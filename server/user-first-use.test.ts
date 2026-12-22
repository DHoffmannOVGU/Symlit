import assert from "node:assert/strict";
import { test } from "node:test";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

withTestDatabase();

// A user row is made on first sign-in. One person finishing sign-in in two
// tabs at once must get one user both times, not a unique-key error.
test("creating the same new user twice at once gives one user", async () => {
  const users = await Promise.all([1, 2, 3].map(() => storage.getOrCreateUser("oidc:same-person")));
  assert.equal(new Set(users.map((user) => user.id)).size, 1);
  assert.equal((await storage.getUserByUsername("oidc:same-person"))?.id, users[0].id);
});

test("an existing user is found, not made again", async () => {
  const first = await storage.getOrCreateUser("oidc:returning");
  assert.equal((await storage.getOrCreateUser("oidc:returning")).id, first.id);
});
