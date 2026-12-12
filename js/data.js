/**
 * Данные точек и слой хранения.
 * Если Firebase настроен — данные в облаке (видны всем, в реальном времени).
 * Если нет — fallback на localStorage (только для локального тестирования).
 */

var DEFAULT_POINTS = [];

// ══════════════════════════════════════════════════════════════
//  Storage layer — Firebase (cloud) or localStorage (fallback)
// ══════════════════════════════════════════════════════════════

var mapPoints = [];
var useFirebase = false;
var pointsRef = null;
var _dataListeners = [];

/** Register a callback that fires whenever mapPoints changes */
function onDataChanged(fn) {
    _dataListeners.push(fn);
}

function _notifyListeners() {
    _dataListeners.forEach(function (fn) { fn(); });
}

// ── Try to init Firebase ──────────────────────────────────────
if (typeof FIREBASE_CONFIG !== "undefined" &&
    FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.databaseURL) {
    try {
        if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
        var db = firebase.database();
        pointsRef = db.ref("points");
        useFirebase = true;
        console.log("[data] Firebase подключён");
    } catch (e) {
        console.warn("[data] Firebase init error, fallback to localStorage:", e);
        useFirebase = false;
    }
}

if (useFirebase) {
    // ── One-time migration: clear all old points ─────────────
    var migrationDone = false;

    // No migration — start immediately
    (function () {
        migrationDone = true;
        // Start listener only AFTER migration is complete
        pointsRef.on("value", function (snapshot) {
            var data = snapshot.val();
            mapPoints = [];
            if (data) {
                Object.keys(data).forEach(function (key) {
                    if (data[key].category !== "crime") {
                        mapPoints.push(data[key]);
                    }
                });
                // Backup to localStorage
                try { localStorage.setItem("atyrau-map-points-backup", JSON.stringify(mapPoints)); } catch (e) {}
            } else {
                // Firebase empty — try restore from backup
                // Восстановление разрешено правилами только сотрудникам с входом
                var canWrite = !!(firebase.auth && firebase.auth().currentUser);
                var backup = canWrite ? localStorage.getItem("atyrau-map-points-backup") : null;
                if (backup) {
                    try {
                        var restored = JSON.parse(backup);
                        if (restored.length > 0) {
                            console.log("[data] Firebase пуст, восстанавливаем " + restored.length + " точек из бэкапа...");
                            mapPoints = restored;
                            restored.forEach(function (p) {
                                pointsRef.child(String(p.id)).set(p);
                            });
                        }
                    } catch (e) {}
                }
            }
            _notifyListeners();
        });
    })();

} else {
    // ── localStorage fallback ─────────────────────────────────
    console.log("[data] Firebase не настроен — используется localStorage");

    var STORAGE_KEY = "atyrau-map-points";

    // Clear old localStorage data
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("atyrau-map-suggestions");

    mapPoints = [];

    // Notify after app.js has had a chance to register its listener
    setTimeout(function () { _notifyListeners(); }, 0);
}

// ══════════════════════════════════════════════════════════════
//  Public API (used by app.js)
// ══════════════════════════════════════════════════════════════

/** Save a single new/updated point */
function savePoint(point) {
    if (useFirebase) {
        pointsRef.child(String(point.id)).set(point);
    } else {
        // update local array
        var idx = mapPoints.findIndex(function (p) { return p.id === point.id; });
        if (idx !== -1) {
            mapPoints[idx] = point;
        } else {
            mapPoints.push(point);
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(mapPoints));
        _notifyListeners();
    }
}

/** Delete a point by id */
function deletePoint(id) {
    if (useFirebase) {
        pointsRef.child(String(id)).remove();
    } else {
        mapPoints = mapPoints.filter(function (p) { return p.id !== id; });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(mapPoints));
        _notifyListeners();
    }
}

/** Get next available id */
function getNextId() {
    var max = 0;
    mapPoints.forEach(function (p) {
        if (p.id > max) max = p.id;
    });
    return max + 1;
}

// ══════════════════════════════════════════════════════════════
//  Suggestions (citizen feedback) — same storage pattern
// ══════════════════════════════════════════════════════════════

var mapSuggestions = [];
var suggestionsRef = null;
var _suggestionsListeners = [];

function onSuggestionsChanged(fn) {
    _suggestionsListeners.push(fn);
}

function _notifySuggestionsListeners() {
    _suggestionsListeners.forEach(function (fn) { fn(); });
}

if (useFirebase) {
    suggestionsRef = db.ref("suggestions");
    // Заявки читают только сотрудники с входом (правила базы). Гражданин может
    // только отправить новую заявку, поэтому подписываемся после входа в Firebase.
    var _suggestionsSubscribed = false;
    var _onSuggestions = function (snapshot) {
        var data = snapshot.val();
        mapSuggestions = [];
        if (data) {
            Object.keys(data).forEach(function (key) {
                mapSuggestions.push(data[key]);
            });
        }
        _notifySuggestionsListeners();
    };
    var _onSuggestionsError = function (err) {
        _suggestionsSubscribed = false;
        console.warn("[data] Нет доступа к заявкам:", err && err.message);
    };
    var _watchUser = typeof onFirebaseUser === "function" ? onFirebaseUser : function (cb) { cb({}); };
    _watchUser(function (user) {
        if (user && !_suggestionsSubscribed) {
            _suggestionsSubscribed = true;
            suggestionsRef.on("value", _onSuggestions, _onSuggestionsError);
        } else if (!user && _suggestionsSubscribed) {
            suggestionsRef.off("value", _onSuggestions);
            _suggestionsSubscribed = false;
            mapSuggestions = [];
            _notifySuggestionsListeners();
        }
    });
} else {
    var SUGGESTIONS_KEY = "atyrau-map-suggestions";

    function _loadSuggestions() {
        var saved = localStorage.getItem(SUGGESTIONS_KEY);
        if (saved) {
            try { return JSON.parse(saved); } catch (e) { /* corrupted */ }
        }
        return [];
    }

    mapSuggestions = _loadSuggestions();
    setTimeout(function () { _notifySuggestionsListeners(); }, 0);
}

/** Save a new suggestion */
function saveSuggestion(suggestion) {
    if (useFirebase) {
        suggestionsRef.child(String(suggestion.id)).set(suggestion);
    } else {
        var idx = mapSuggestions.findIndex(function (s) { return s.id === suggestion.id; });
        if (idx !== -1) {
            mapSuggestions[idx] = suggestion;
        } else {
            mapSuggestions.push(suggestion);
        }
        localStorage.setItem(SUGGESTIONS_KEY, JSON.stringify(mapSuggestions));
        _notifySuggestionsListeners();
    }
}

/** Delete a suggestion by id */
function deleteSuggestion(id) {
    if (useFirebase) {
        suggestionsRef.child(String(id)).remove();
    } else {
        mapSuggestions = mapSuggestions.filter(function (s) { return s.id !== id; });
        localStorage.setItem(SUGGESTIONS_KEY, JSON.stringify(mapSuggestions));
        _notifySuggestionsListeners();
    }
}

/**
 * Id новой заявки. Гражданин не видит чужие заявки, поэтому max+1 дал бы
 * занятый id, а правила разрешают только создание новой записи.
 * Берём время в мс плюс случайный хвост.
 */
function getNextSuggestionId() {
    var id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    var taken = mapSuggestions.some(function (s) { return s.id === id; });
    return taken ? id + 1 : id;
}
