import { handle } from "./app.ts";

export { Gateway } from "./gateway.ts";

export default {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) =>
    handle(request, env, {
      ctx,
      getGateway: () => env.GATEWAY.getByName("mao"),
    }),
} satisfies ExportedHandler<Env>;
