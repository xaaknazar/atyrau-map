// api/firebase-token.js
// Выдаёт Firebase custom token с ролью из серверной сессии (/api/login).
// Без зависимостей: подпись RS256 через встроенный crypto.
// Нужна переменная окружения в Vercel:
//   FIREBASE_SERVICE_ACCOUNT_JSON = содержимое JSON-ключа сервисного аккаунта
//   (Firebase Console → Project settings → Service accounts → Generate new private key)
var crypto = require("crypto");
var auth = require("./_auth");

function b64u(v) {
    return Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
}

module.exports = async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    var s = auth.getSession(req);
    if (!s || !s.role) { res.status(401).json({ error: "Требуется вход" }); return; }

    var sa;
    try { sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "{}"); } catch (e) { sa = {}; }
    if (!sa.client_email || !sa.private_key) {
        res.status(500).json({ error: "FIREBASE_SERVICE_ACCOUNT_JSON не задан" });
        return;
    }

    var now = Math.floor(Date.now() / 1000);
    var head = b64u({ alg: "RS256", typ: "JWT" });
    var body = b64u({
        iss: sa.client_email,
        sub: sa.client_email,
        aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
        iat: now,
        exp: now + 3600,
        uid: "role-" + s.role,
        claims: { role: s.role }
    });
    var sig = crypto.createSign("RSA-SHA256").update(head + "." + body).sign(sa.private_key).toString("base64url");
    res.status(200).json({ token: head + "." + body + "." + sig });
};
