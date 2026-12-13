export { Gateway } from "./gateway.ts";
import { handle } from "./app.js";

export default {
  fetch: (request, env, ctx) =>
    handle(request, env, {
      ctx,
      getGateway: (environment) => environment.GATEWAY.getByName("mao"),
    }),
};
