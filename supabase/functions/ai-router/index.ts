import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
];

function normalizeGeminiModel(rawModel?: string): string {
  const cleaned = (rawModel || "").trim().replace(/^models\//i, "");
  return cleaned || GEMINI_FALLBACK_MODELS[0];
}

async function callGeminiWithFallback(
  apiKey: string,
  prompt: string,
  requestedModel?: string
) {
  const candidates = Array.from(
    new Set([normalizeGeminiModel(requestedModel), ...GEMINI_FALLBACK_MODELS])
  );

  let lastStatus = 404;
  let lastBody = "";

  for (const model of candidates) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent` +
      `?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
      }),
    });

    const text = await res.text();
    if (res.ok) {
      return {
        ok: true,
        status: res.status,
        model,
        data: JSON.parse(text),
      };
    }

    lastStatus = res.status;
    lastBody = text;
    if (res.status !== 404) break;
  }

  return { ok: false, status: lastStatus, error: lastBody };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "GEMINI_API_KEY em falta" }),
        {
          status: 500,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    const body = await req.json();
    const prompt = String(body?.prompt || "").trim();
    const requestedModel = body?.model as string | undefined;

    if (!prompt) {
      return new Response(
        JSON.stringify({ error: "Campo 'prompt' obrigatório" }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    const result = await callGeminiWithFallback(apiKey, prompt, requestedModel);
    if (!result.ok) {
      return new Response(
        JSON.stringify({
          error: "Falha na chamada ao Gemini",
          status: result.status,
          details: result.error,
        }),
        {
          status: result.status,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        }
      );
    }

    const text =
      result.data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";

    return new Response(
      JSON.stringify({
        ok: true,
        provider: "gemini",
        model: result.model,
        output: text,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: "Erro interno na ai-router",
        details: err instanceof Error ? err.message : String(err),
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }
});
