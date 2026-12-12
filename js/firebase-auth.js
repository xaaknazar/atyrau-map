/**
 * Вход в Firebase по серверной сессии.
 *
 * Пароль проверяет только сервер (/api/login). После входа сервер выдаёт
 * Firebase custom token с ролью (/api/firebase-token), и правила базы
 * (database.rules.json) пускают к закрытым узлам только по этой роли.
 *
 * Подключать после firebase-app/auth/database-compat и firebase-config.js.
 */
(function () {
    "use strict";

    function _hasAuth() {
        return typeof firebase !== "undefined" && !!firebase.auth;
    }

    function fbApp() {
        if (typeof firebase === "undefined") return null;
        if (firebase.apps && firebase.apps.length) return firebase.app();
        if (typeof FIREBASE_CONFIG === "undefined") return null;
        return firebase.initializeApp(FIREBASE_CONFIG);
    }

    /** Получить токен с сервера и войти в Firebase. Promise<user|null> */
    function fbSignIn() {
        if (!_hasAuth() || !fbApp()) return Promise.resolve(null);
        return fetch("/api/firebase-token", { credentials: "include", cache: "no-store" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) {
                if (!j || !j.token) return null;
                return firebase.auth().signInWithCustomToken(j.token).then(function (c) { return c.user; });
            })
            .catch(function (e) {
                console.warn("[auth] Не удалось войти в Firebase:", e && e.message);
                return null;
            });
    }

    function fbSignOut() {
        if (!_hasAuth() || !fbApp()) return Promise.resolve();
        return firebase.auth().signOut().catch(function () {});
    }

    /** Полный выход: серверная сессия + Firebase + роль в браузере */
    function appLogout() {
        try { localStorage.removeItem("atyrau-auth-role"); } catch (e) {}
        return Promise.all([
            fetch("/api/logout", { method: "POST", credentials: "include" }).catch(function () {}),
            fbSignOut()
        ]);
    }

    /** Вход по паролю на сервере. Promise<{ok, role, error}> */
    function serverLogin(password) {
        return fetch("/api/login", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: password })
        }).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
                return { ok: r.ok && !!j.ok, role: j.role || null, error: j.error || null };
            });
        }).catch(function () {
            return { ok: false, role: null, error: "Ошибка сети, попробуйте ещё раз" };
        });
    }

    /**
     * Вызывает cb(user|null) при каждом изменении входа в Firebase.
     * Если auth-скрипт не подключён — один раз cb(null).
     */
    function onFirebaseUser(cb) {
        if (!_hasAuth() || !fbApp()) { setTimeout(function () { cb(null); }, 0); return; }
        firebase.auth().onAuthStateChanged(function (u) { cb(u || null); });
    }

    function _claimRole(user) {
        if (!user) return Promise.resolve(null);
        return user.getIdTokenResult().then(function (t) { return (t.claims && t.claims.role) || null; })
            .catch(function () { return null; });
    }

    /**
     * Сверка при загрузке страницы: серверная сессия ↔ вход в Firebase.
     *  - есть сессия, а в Firebase нет входа (или другая роль) → входим заново;
     *  - сессии нет → выходим из Firebase; если в браузере осталась роль от
     *    старого входа — сбрасываем её и перезагружаем страницу.
     * fbReady — Promise<user|null>, разрешается после сверки.
     */
    var fbReady = new Promise(function (resolve) {
        if (!_hasAuth() || !fbApp()) { resolve(null); return; }
        var first = true;
        firebase.auth().onAuthStateChanged(function (user) {
            if (!first) return;
            first = false;
            fetch("/api/me", { credentials: "include", cache: "no-store" })
                .then(function (r) { return r.json(); })
                .then(function (me) {
                    if (me && me.authenticated) {
                        return _claimRole(user).then(function (role) {
                            if (user && role === me.role) return user;
                            return fbSignIn();
                        });
                    }
                    var localRole = null;
                    try { localRole = localStorage.getItem("atyrau-auth-role"); } catch (e) {}
                    return fbSignOut().then(function () {
                        if (me && me.authenticated === false && localRole) {
                            // Роль осталась от старого (браузерного) входа, сессии нет
                            try { localStorage.removeItem("atyrau-auth-role"); } catch (e) {}
                            window.location.reload();
                        }
                        return null;
                    });
                })
                .catch(function () { return user || null; }) // /api/me недоступно — ничего не трогаем
                .then(resolve);
        });
    });

    window.fbApp = fbApp;
    window.fbSignIn = fbSignIn;
    window.fbSignOut = fbSignOut;
    window.fbReady = fbReady;
    window.appLogout = appLogout;
    window.serverLogin = serverLogin;
    window.onFirebaseUser = onFirebaseUser;
})();
