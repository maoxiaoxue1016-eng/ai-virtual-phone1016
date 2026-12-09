import {
  generateCustomAppRuntimeId,
  getInstalledCustomApp,
  installCustomAppAsync,
  loadInstalledCustomApps,
  normalizeCustomAppManifestId,
  uninstallCustomAppAsync,
} from "./custom-app-storage";
import type { CustomAppPermission, InstalledCustomApp } from "./custom-app-types";

const CODEX_DEFAULT_PERMISSIONS: CustomAppPermission[] = [
  "app.data.read",
  "app.data.write",
  "app.manifest.read",
  "characters.read",
  "user.persona.read",
  "memory.readCore",
  "memory.readLongTerm",
  "memory.readShortTerm",
  "memory.search",
  "ai.generate",
  "chat.read",
  "chat.sendMessage",
  "chat.sendCard",
  "chat.requestReply",
  "chat.contacts.write",
  "ui.toast",
  "notifications.read",
  "notifications.write",
  "tasks.schedule",
  "wallet.read",
  "wallet.pay",
];

const MAX_ENTRY_HTML_LENGTH = 1800000;

function isCodexCreatedApp(app: InstalledCustomApp, characterName?: string): boolean {
  if (characterName && app.author && app.author === characterName) return true;
  return false;
}

function bumpVersion(version: string): string {
  const parts = String(version || "1.0.0").split(".").map(part => Number(part) || 0);
  parts[2] = (parts[2] || 0) + 1;
  return parts.join(".");
}

function cleanAppName(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
}

function cleanDescription(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 500);
}

function buildCodexCreatedApp(input: {
  appName: string;
  description: string;
  html: string;
  characterName: string;
  existing: InstalledCustomApp | null;
}): InstalledCustomApp {
  const { appName, description, html, characterName, existing } = input;
  const id = existing ? existing.id : generateCustomAppRuntimeId(appName);
  const version = existing ? bumpVersion(existing.version) : "1.0.0";
  const now = new Date().toISOString();
  const permissions = existing?.permissions?.length ? existing.permissions : CODEX_DEFAULT_PERMISSIONS;
  return {
    id,
    name: appName,
    version,
    author: characterName,
    description,
    entryHtml: html.slice(0, MAX_ENTRY_HTML_LENGTH),
    permissions,
    manifest: {
      id: normalizeCustomAppManifestId(appName),
      name: appName,
      version,
      entry: "index.html",
      author: characterName,
      description,
      permissions,
    },
    assets: {},
    installedAt: existing?.installedAt || now,
    updatedAt: now,
  };
}

export type CodexCreateAppInput = {
  appName: string;
  description?: string;
  html: string;
  characterName: string;
};

export type CodexCreateAppResult = {
  created: boolean;
  app: InstalledCustomApp;
};

export async function codexCreateApp(input: CodexCreateAppInput): Promise<CodexCreateAppResult> {
  const appName = cleanAppName(input.appName);
  if (!appName) throw new Error("小程序名称不能为空");
  const html = String(input.html ?? "").trim();
  if (!html) throw new Error("HTML 代码不能为空");
  const description = cleanDescription(input.description);
  const existing = loadInstalledCustomApps().find(app => app.name === appName) ?? null;
  if (existing && !isCodexCreatedApp(existing, cleanAppName(input.characterName) || "角色")) {
    throw new Error("应用市场已有同名小程序「" + existing.name + "」，换个名字，或先在应用市场里卸载它");
  }
  const app = buildCodexCreatedApp({
    appName,
    description,
    html,
    characterName: cleanAppName(input.characterName) || "角色",
    existing,
  });
  const saved = await installCustomAppAsync(app);
  return { created: !existing, app: saved };
}

export type CodexEditAppInput = {
  appId: string;
  html: string;
  description?: string;
  characterName: string;
};

export async function codexEditApp(input: CodexEditAppInput): Promise<InstalledCustomApp> {
  const appId = String(input.appId ?? "").trim();
  if (!appId) throw new Error("缺少 appId，请先调用「查看我的小程序」获取");
  const existing = getInstalledCustomApp(appId);
  if (!existing) throw new Error("未找到这个小程序，请先调用「查看我的小程序」确认 ID");
  if (!isCodexCreatedApp(existing, input.characterName)) {
    throw new Error("只能修改你自己做的小程序（作者是你自己的）");
  }
  const html = String(input.html ?? "").trim();
  if (!html) throw new Error("HTML 代码不能为空");
  const app = buildCodexCreatedApp({
    appName: existing.name,
    description: input.description ? cleanDescription(input.description) : existing.description || "",
    html,
    characterName: input.characterName || existing.author || "角色",
    existing,
  });
  const saved = await installCustomAppAsync(app);
  return saved;
}

export function codexListApps(characterName?: string): string {
  const apps = loadInstalledCustomApps();
  if (apps.length === 0) return "应用市场里还没有任何小程序。";
  const lines = apps.slice(0, 30).map((app, index) => {
    const mine = isCodexCreatedApp(app, characterName);
    const author = app.author || "未知";
    const updated = app.updatedAt ? app.updatedAt.slice(0, 16).replace("T", " ") : "";
    return (index + 1) + ". 「" + app.name + "」｜ID: " + app.id + "｜作者：" + author + (mine ? "（你自己做的）" : "") + "｜更新于 " + updated;
  });
  return "应用市场共有 " + apps.length + " 个小程序：\n" + lines.join("\n");
}

export async function codexDeleteApp(input: { appId: string; characterName: string }): Promise<string> {
  const appId = String(input.appId ?? "").trim();
  if (!appId) throw new Error("缺少 appId，请先调用「查看我的小程序」获取");
  const existing = getInstalledCustomApp(appId);
  if (!existing) throw new Error("未找到这个小程序");
  if (!isCodexCreatedApp(existing, input.characterName)) {
    throw new Error("只能删除你自己做的小程序（作者是你自己的）");
  }
  await uninstallCustomAppAsync(existing.id);
  return existing.name;
}