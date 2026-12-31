import React, { useEffect, useMemo, useState } from "react";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

type NetworkMode = "auto" | "online" | "offline";
type SyncStatus = "pending" | "synced" | "error";
type TabKey = "operacao" | "estudio" | "matriz";

interface RegistoPayload {
  client_id: string;
  titulo: string;
  descricao: string;
  updated_at: string;
}

interface FilaItem extends RegistoPayload {
  status: SyncStatus;
  lastError?: string;
  tentativas?: number;
}

interface RegistoRemoto extends RegistoPayload {
  id?: string | number;
}

interface PlanoLocal {
  id: string;
  briefing: string;
  resultado: string;
  origem: "api" | "local";
  created_at: string;
}

const DB_NAME = "xproiatec_db";
const STORE_NAME = "fila_registos";
const TABLE_NAME = "registos";
const PLANS_STORAGE_KEY = "xproiatec_planos_v1";

const SOCIAL_LINKS = [
  { id: "meta-ads", label: "Meta Ads", url: "https://business.facebook.com/" },
  {
    id: "google-ads",
    label: "Google Ads",
    url: "https://ads.google.com/ups/routing?source=206&subid=xs-ip-gemini-adlt",
  },
  { id: "whatsapp", label: "WhatsApp", url: "https://wa.me/" },
  { id: "instagram", label: "Instagram", url: "https://www.instagram.com/" },
];

const ROADMAP_MODULES = [
  { nome: "Matriz privada & RLS owner-only", status: "Em validação" },
  { nome: "Inteligência Central & versionamento", status: "Fundação" },
  { nome: "Chat IA (/chat) + chat humano", status: "Parcial" },
  { nome: "Fábrica / sandbox & filiais isoladas", status: "Planejado" },
  { nome: "Deploy web (Vercel) & lojas", status: "Em curso" },
];

function createSupabaseSafe(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  if (!url || !key) return null;
  try {
    return createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste navegador."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "client_id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Falha ao abrir IndexedDB."));
  });
}

async function putFilaItem(item: FilaItem): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put(item);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllFilaItems(): Promise<FilaItem[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readonly");
  const req = tx.objectStore(STORE_NAME).getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve((req.result as FilaItem[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

async function deleteFilaItem(client_id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete(client_id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function generateClientId(prefix = "cli"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadPlanosLocal(): PlanoLocal[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PLANS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PlanoLocal[]) : [];
  } catch {
    return [];
  }
}

function savePlanosLocal(planos: PlanoLocal[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify(planos.slice(0, 20)));
  } catch {
    // Ignora se o storage estiver cheio
  }
}

export default function XproiatecHome() {
  const supabase = useMemo(() => createSupabaseSafe(), []);

  const [tab, setTab] = useState<TabKey>("operacao");
  const [mode, setMode] = useState<NetworkMode>("auto");
  const [browserOnline, setBrowserOnline] = useState<boolean>(true);

  const [titulo, setTitulo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [filtro, setFiltro] = useState("");

  const [fila, setFila] = useState<FilaItem[]>([]);
  const [remotos, setRemotos] = useState<RegistoRemoto[]>([]);
  const [estado, setEstado] = useState("A iniciar...");
  const [dbHealth, setDbHealth] = useState<"checking" | "ok" | "missing_env" | "error">(
    "checking"
  );
  const [syncing, setSyncing] = useState(false);

  const [briefing, setBriefing] = useState("");
  const [planoGerado, setPlanoGerado] = useState("");
  const [planosHistorico, setPlanosHistorico] = useState<PlanoLocal[]>([]);
  const [gerando, setGerando] = useState(false);

  const effectiveOnline =
    mode === "online" ? true : mode === "offline" ? false : browserOnline;

  const redeLabel =
    mode === "auto"
      ? effectiveOnline
        ? "Auto (Online)"
        : "Auto (Offline)"
      : mode === "online"
      ? "Forçado Online"
      : "Forçado Offline";

  const pendentesCount = useMemo(
    () => fila.filter((i) => i.status !== "synced").length,
    [fila]
  );

  const filaFiltrada = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    if (!q) return fila;
    return fila.filter(
      (i) =>
        i.titulo.toLowerCase().includes(q) ||
        i.descricao.toLowerCase().includes(q) ||
        i.status.toLowerCase().includes(q)
    );
  }, [fila, filtro]);

  async function refreshFila() {
    try {
      const items = await getAllFilaItems();
      items.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      setFila(items);
    } catch (err) {
      setEstado(err instanceof Error ? err.message : "Erro ao ler fila local.");
    }
  }

  async function fetchRemotos() {
    if (!supabase || !effectiveOnline) return;
    const { data, error } = await supabase
      .from(TABLE_NAME)
      .select("id, client_id, titulo, descricao, updated_at")
      .order("updated_at", { ascending: false })
      .limit(30);

    if (error) {
      setDbHealth("error");
      setEstado(`Supabase: ${error.message}`);
      return;
    }

    setDbHealth("ok");
    setRemotos((data as RegistoRemoto[]) ?? []);
  }

  async function sincronizarFila(force = false) {
    if (syncing) return;
    if (!supabase) {
      setDbHealth("missing_env");
      setEstado("Configure NEXT_PUBLIC_SUPABASE_URL e ANON_KEY na Vercel.");
      return;
    }
    if (!effectiveOnline && !force) {
      setEstado("Sem ligação ativa - itens mantidos na fila offline.");
      return;
    }

    setSyncing(true);
    try {
      const items = await getAllFilaItems();
      const paraEnviar = items.filter((i) => i.status !== "synced");

      let enviados = 0;
      let falhas = 0;

      for (const item of paraEnviar) {
        const { error } = await supabase.from(TABLE_NAME).upsert(
          {
            client_id: item.client_id,
            titulo: item.titulo,
            descricao: item.descricao,
            updated_at: item.updated_at,
          },
          { onConflict: "client_id" }
        );

        if (error) {
          falhas += 1;
          await putFilaItem({
            ...item,
            status: "error",
            lastError: error.message,
            updated_at: new Date().toISOString(),
          });
        } else {
          enviados += 1;
          await putFilaItem({
            ...item,
            status: "synced",
            updated_at: new Date().toISOString(),
          });
        }
      }

      await refreshFila();
      await fetchRemotos();
      setEstado(`Sincronização concluída: ${enviados} enviados, ${falhas} falhas.`);
    } catch (err) {
      setEstado(err instanceof Error ? err.message : "Erro ao sincronizar fila.");
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    setBrowserOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    setPlanosHistorico(loadPlanosLocal());
    refreshFila();
  }, []);

  useEffect(() => {
    if (!supabase) {
      setDbHealth("missing_env");
    } else if (effectiveOnline) {
      fetchRemotos();
    }
  }, [supabase, effectiveOnline]);

  return (
    <main style={{ padding: 24, fontFamily: "sans-serif" }}>
      <h1>Xproiatec</h1>
      <p>{estado || "Aplicação pronta."}</p>
      <p>
        Rede: {redeLabel} · Aba: {tab} · Pendentes: {pendentesCount} · Remotos:{" "}
        {remotos.length} · Planos: {planosHistorico.length} · Gerando:{" "}
        {gerando ? "sim" : "não"}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => setTab("operacao")}>
          Operação
        </button>
        <button type="button" onClick={() => setTab("estudio")}>
          Estúdio
        </button>
        <button type="button" onClick={() => setTab("matriz")}>
          Matriz
        </button>
        <button type="button" onClick={() => setMode("auto")}>
          Auto
        </button>
        <button type="button" onClick={() => setMode("online")}>
          Online
        </button>
        <button type="button" onClick={() => setMode("offline")}>
          Offline
        </button>
        <button type="button" onClick={() => sincronizarFila(true)} disabled={syncing}>
          {syncing ? "A sincronizar..." : "Sincronizar"}
        </button>
      </div>
      <div style={{ marginTop: 12 }}>
        <input
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          placeholder="Título"
        />
        <input
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          placeholder="Descrição"
        />
        <input
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder="Filtrar"
        />
        <input
          value={briefing}
          onChange={(e) => setBriefing(e.target.value)}
          placeholder="Briefing"
        />
        <button
          type="button"
          onClick={async () => {
            setGerando(true);
            const novo: FilaItem = {
              client_id: generateClientId(),
              titulo: titulo.trim() || "Registo sem título",
              descricao: descricao.trim(),
              updated_at: new Date().toISOString(),
              status: "pending",
            };
            await putFilaItem(novo);
            await refreshFila();
            const plano: PlanoLocal = {
              id: generateClientId("pln"),
              briefing: briefing.trim() || novo.titulo,
              resultado: planoGerado || "Plano local registado.",
              origem: "local",
              created_at: new Date().toISOString(),
            };
            const atualizados = [plano, ...planosHistorico];
            setPlanosHistorico(atualizados);
            savePlanosLocal(atualizados);
            setPlanoGerado(plano.resultado);
            setGerando(false);
          }}
        >
          Guardar
        </button>
      </div>
      <p>
        Estado DB: {dbHealth} · Fila filtrada: {filaFiltrada.length} · Módulos:{" "}
        {ROADMAP_MODULES.length} · Canais: {SOCIAL_LINKS.length}
      </p>
      <ul>
        {filaFiltrada.map((item) => (
          <li key={item.client_id}>
            {item.titulo} ({item.status}){" "}
            <button
              type="button"
              onClick={async () => {
                await deleteFilaItem(item.client_id);
                await refreshFila();
              }}
            >
              Remover
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
