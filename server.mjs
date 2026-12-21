// Sert le site (dist/) et envoie les e-mails des formulaires côté serveur.
// La clé Resend reste dans la variable d'environnement RESEND_API_KEY du serveur :
// elle n'est jamais incluse dans le JavaScript envoyé au navigateur.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const PORT = process.env.PORT || 3000;
const DIST = path.resolve("dist");
const RESEND_API_KEY = process.env.RESEND_API_KEY;

// Destinataires fixés ici (pas par le navigateur), pour que l'API ne puisse pas
// servir à envoyer des mails à n'importe qui.
const FORMS = {
    contact: {
        from: process.env.CONTACT_FROM || "contacte@eurekaglobal.site",
        to: (process.env.CONTACT_TO || "sergekota@gmail.com").split(","),
        subject: "Nouvelle soumission de formulaire",
        title: "Nouvelle soumission de formulaire",
        rows: [
            ["Nom", (v) => `${v.fname || ""} ${v.lname || ""}`],
            ["Email", (v) => v.email],
            ["Téléphone", (v) => v.phone],
            ["Nom de la société", (v) => v.societe || "Non spécifié"],
            ["Effectifs", (v) => v.effectif],
            ["Type d'entreprise", (v) => v.typesociete],
            ["Sujet d'intérêt", (v) => v.interest],
            ["Message", (v) => v.message || "Non spécifié"],
        ],
    },
    devis: {
        from: process.env.DEVIS_FROM || "devis@eurekaglobal.site",
        to: (process.env.DEVIS_TO || "info@EurekaGlobal.site,sergekota@gmail.com").split(","),
        subject: "Demande de devis",
        title: "Nouvelle demande de devis",
        rows: [
            ["Nom", (v) => v.fname],
            ["Email", (v) => v.email],
            ["Téléphone", (v) => v.phone],
            ["Effectifs", (v) => v.effectif],
            ["Type d'entreprise", (v) => v.societe],
            ["Sujet d'intérêt", (v) => v.interest],
        ],
    },
};

const escapeHtml = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const cell = 'style="border: 1px solid #ddd; padding: 8px;"';
const renderHtml = (form, v) => `
<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
  <h2 style="color: #002267FF;">${form.title}</h2>
  <p>Bonjour,</p>
  <p>Vous avez reçu une nouvelle demande avec les détails suivants :</p>
  <table style="width: 100%; border-collapse: collapse;">
    ${form.rows.map(([label, get]) => `<tr><td ${cell}><strong>${label} :</strong></td><td ${cell}>${escapeHtml(get(v))}</td></tr>`).join("")}
  </table>
  <p style="margin-top: 20px;">Cordialement,</p>
  <p><strong>L'équipe Eureka Global</strong></p>
</div>`;

// Limite simple : 5 envois par adresse IP toutes les 10 minutes.
const hits = new Map();
const tooMany = (ip) => {
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
    recent.push(now);
    hits.set(ip, recent);
    return recent.length > 5;
};

const json = (res, code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
};

async function handleContact(req, res) {
    if (!RESEND_API_KEY) return json(res, 500, { error: "RESEND_API_KEY manquante" });
    const ip = req.headers["x-forwarded-for"]?.split(",")[0].trim() || req.socket.remoteAddress;
    if (tooMany(ip)) return json(res, 429, { error: "Trop de demandes" });

    let raw = "";
    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 20_000) return json(res, 413, { error: "Message trop long" });
    }
    let values;
    try {
        values = JSON.parse(raw);
    } catch {
        return json(res, 400, { error: "JSON invalide" });
    }
    const form = FORMS[values?.type];
    if (!form || !values.email) return json(res, 400, { error: "Formulaire invalide" });

    const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: form.from, to: form.to, subject: form.subject, html: renderHtml(form, values) }),
    });
    if (!r.ok) {
        console.error("Resend a refusé l'envoi :", r.status, await r.text());
        return json(res, 502, { error: "Envoi impossible" });
    }
    return json(res, 200, { ok: true });
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2" };

async function serveStatic(req, res) {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(DIST, urlPath);
    if (!file.startsWith(DIST)) file = path.join(DIST, "index.html");
    try {
        if (!(await stat(file)).isFile()) throw new Error();
    } catch {
        file = path.join(DIST, "index.html"); // routes gérées côté client
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
}

http.createServer(async (req, res) => {
    try {
        if (req.url === "/health") return json(res, 200, { ok: true });
        if (req.method === "POST" && req.url === "/api/contact") return await handleContact(req, res);
        if (req.method === "GET" || req.method === "HEAD") return await serveStatic(req, res);
        json(res, 405, { error: "Méthode non autorisée" });
    } catch (e) {
        console.error(e);
        json(res, 500, { error: "Erreur serveur" });
    }
}).listen(PORT, () => console.log(`Serveur prêt sur le port ${PORT}`));
