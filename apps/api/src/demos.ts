import type { FastifyInstance } from "fastify";
import { actionAccess } from "./lab.js";
import { config } from "../../../packages/shared/src/config.js";
import { LabError } from "../../../packages/shared/src/errors.js";
export async function demoRoutes(app: FastifyInstance) {
  async function forward(path: string, body: unknown) {
    let r: Response;
    try {
      r = await fetch(`http://operator:3001${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-operator-token": config.testToken,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new LabError(
        "DEMO_OPERATOR_UNAVAILABLE",
        "Chưa kết nối được bộ điều khiển demo. Khởi động stack bằng docker:up rồi thử lại.",
        false,
        503,
      );
    }
    return { status: r.status, body: await r.json() };
  }
  app.post("/api/demos", async (req, reply) => {
    actionAccess(req);
    const r = await forward("/sessions", req.body);
    return reply.code(r.status).send(r.body);
  });
  for (const [route, recover] of [
    ["step", false],
    ["restore", true],
  ] as const)
    app.post<{ Params: { id: string }; Body: { step?: number } }>(
      `/api/demos/:id/${route}`,
      async (req, reply) => {
        actionAccess(req);
        if (!/^[a-f0-9-]{36}$/.test(req.params.id))
          throw new LabError("INVALID_DEMO", "Demo không hợp lệ.", false, 400);
        const r = await forward(
          `/sessions/${req.params.id}/action`,
          recover ? { recover: true } : { step: req.body?.step },
        );
        return reply.code(r.status).send(r.body);
      },
    );
}
