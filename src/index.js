// Entrada do Worker: /api/* vai para a API; o resto é a página (pasta public).
import { onRequest } from "./api.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const rota = url.pathname.slice(5).split("/").filter(Boolean).map(decodeURIComponent);
      return onRequest({ request, env, params: { rota } });
    }
    return env.ASSETS.fetch(request);
  },
};
