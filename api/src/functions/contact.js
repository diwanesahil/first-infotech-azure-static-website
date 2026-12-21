"use strict";

const { app } = require("@azure/functions");
const { handleContact } = require("../lib/handler");

app.http("contact", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "contact",
  handler: (request, context) =>
    handleContact(request, {
      log: { info: (m) => context.log(m), warn: (m) => context.warn(m), error: (m) => context.error(m) },
    }),
});
