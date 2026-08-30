/*:
 * @plugindesc Keeps the Ao Oni 2016 web build running through recoverable runtime and asset-loading errors.
 * @author Ao Oni 2016 Restored
 *
 * @help
 * Recovery behavior:
 * - Prevents stale asynchronous Bitmap callbacks from reading null width/height.
 * - Replaces failed image loads with a transparent 1x1 bitmap.
 * - Treats failed audio loads as silence instead of throwing.
 * - Logs runtime exceptions and resumes the next frame while a game scene is active.
 * - Keeps startup/data/plugin failures fatal, because continuing without core data is unsafe.
 *
 * Debug from DevTools:
 *   AooniCrashGuard.getLog()
 *   AooniCrashGuard.clearLog()
 */
(function() {
    'use strict';

    var Guard = window.AooniCrashGuard = window.AooniCrashGuard || {};
    Guard.version = '1.0.0';
    Guard._log = Guard._log || [];
    Guard._maxLog = 100;
    Guard._recent = {};
    Guard._toast = null;

    Guard._message = function(error) {
        if (error == null) return 'Unknown error';
        return String(error.message || error);
    };

    Guard._signature = function(error) {
        var message = Guard._message(error);
        var stack = error && error.stack ? String(error.stack).split('\n').slice(0, 3).join('\n') : '';
        return message + '\n' + stack;
    };

    Guard._record = function(kind, error, extra) {
        var now = Date.now();
        var item = {
            time: new Date(now).toISOString(),
            kind: kind,
            message: Guard._message(error),
            stack: error && error.stack ? String(error.stack) : null,
            extra: extra || null
        };
        Guard._log.push(item);
        if (Guard._log.length > Guard._maxLog) Guard._log.shift();

        var sig = Guard._signature(error);
        var state = Guard._recent[sig];
        if (!state || now - state.first > 5000) {
            state = Guard._recent[sig] = { first: now, count: 0 };
        }
        state.count++;
        state.last = now;

        if (state.count <= 3 || state.count === 10 || state.count % 60 === 0) {
            console.warn('[AooniCrashGuard][' + kind + ']', error, extra || '');
        }
        return state.count;
    };

    Guard.getLog = function() {
        return Guard._log.slice();
    };

    Guard.clearLog = function() {
        Guard._log.length = 0;
        Guard._recent = {};
    };

    Guard._showToast = function(text) {
        try {
            if (!document.body) return;
            if (!Guard._toast) {
                var div = document.createElement('div');
                div.id = 'aooni-crash-guard-toast';
                div.style.position = 'fixed';
                div.style.left = '10px';
                div.style.bottom = '10px';
                div.style.zIndex = '2147483647';
                div.style.maxWidth = 'min(560px, calc(100vw - 20px))';
                div.style.padding = '7px 10px';
                div.style.borderRadius = '6px';
                div.style.background = 'rgba(0,0,0,.78)';
                div.style.color = '#fff';
                div.style.font = '12px/1.35 sans-serif';
                div.style.pointerEvents = 'none';
                div.style.opacity = '0';
                div.style.transition = 'opacity .2s';
                document.body.appendChild(div);
                Guard._toast = div;
            }
            Guard._toast.textContent = 'Recovered from error: ' + text;
            Guard._toast.style.opacity = '1';
            clearTimeout(Guard._toastTimer);
            Guard._toastTimer = setTimeout(function() {
                if (Guard._toast) Guard._toast.style.opacity = '0';
            }, 2500);
        } catch (_) {
        }
    };

    Guard._isFatal = function(error) {
        var message = Guard._message(error);
        return /Failed to load:\s*(data\/|js\/plugins\/)/i.test(message) ||
               /does not support WebGL/i.test(message) ||
               /does not support Web Audio API/i.test(message) ||
               /does not allow to read local files/i.test(message);
    };

    // ---------------------------------------------------------------------
    // 1. Fix the old RPG Maker MV async Bitmap listener race.
    // ---------------------------------------------------------------------
    if (typeof Bitmap !== 'undefined') {
        Bitmap.prototype._callLoadListeners = function() {
            while (this._loadListeners.length > 0) {
                var listener = this._loadListeners.shift();
                try {
                    listener(this);
                } catch (e) {
                    Guard._record('bitmap-listener', e, { url: this._url || null });
                }
            }
        };

        var _Bitmap_onError = Bitmap.prototype._onError;
        Bitmap.prototype._onError = function() {
            var url = this._url || '(unknown image)';
            Guard._record('image-load', new Error('Failed to load image: ' + url), { url: url });

            // Convert the failed resource into a valid transparent bitmap so
            // ImageManager.isReady() does not abort the whole game.
            this._hasError = false;
            this._isLoading = false;
            try {
                this.resize(1, 1);
                if (this.clear) this.clear();
                if (this._setDirty) this._setDirty();
            } catch (e) {
                // Preserve the engine's original state if placeholder creation fails.
                if (_Bitmap_onError) _Bitmap_onError.call(this);
                Guard._record('image-placeholder', e, { url: url });
                return;
            }
            this._callLoadListeners();
            Guard._showToast('missing image → transparent placeholder');
        };
    }

    if (typeof Sprite !== 'undefined') {
        var _Sprite_onBitmapLoad = Sprite.prototype._onBitmapLoad;
        Sprite.prototype._onBitmapLoad = function(loadedBitmap) {
            if (!this._bitmap) return;
            if (loadedBitmap && loadedBitmap !== this._bitmap) return;
            return _Sprite_onBitmapLoad.call(this);
        };
    }

    if (typeof TilingSprite !== 'undefined') {
        var _TilingSprite_onBitmapLoad = TilingSprite.prototype._onBitmapLoad;
        TilingSprite.prototype._onBitmapLoad = function(loadedBitmap) {
            if (!this._bitmap) return;
            if (loadedBitmap && loadedBitmap !== this._bitmap) return;
            return _TilingSprite_onBitmapLoad.call(this);
        };
    }

    // ---------------------------------------------------------------------
    // 2. Missing/failed audio becomes silence instead of a fatal exception.
    // ---------------------------------------------------------------------
    if (typeof AudioManager !== 'undefined') {
        AudioManager.checkWebAudioError = function(webAudio) {
            if (webAudio && webAudio.isError && webAudio.isError()) {
                if (!webAudio.__aooniGuardReported) {
                    webAudio.__aooniGuardReported = true;
                    Guard._record('audio-load', new Error('Failed to load audio: ' + (webAudio.url || '(unknown audio)')));
                    Guard._showToast('missing audio → silence');
                }
                // The stock engine throws here. We intentionally do not.
            }
        };
    }

    // ---------------------------------------------------------------------
    // 3. SceneManager runtime recovery.
    // ---------------------------------------------------------------------
    if (typeof SceneManager !== 'undefined') {
        var _SceneManager_catchException = SceneManager.catchException;
        var _SceneManager_onError = SceneManager.onError;

        SceneManager.catchException = function(error) {
            // Initialization/core-data errors cannot be recovered reliably.
            if (Guard._isFatal(error) || !this._scene) {
                return _SceneManager_catchException.call(this, error);
            }

            var count = Guard._record('runtime', error, {
                scene: this._scene && this._scene.constructor ? this._scene.constructor.name : null
            });
            Guard._showToast(Guard._message(error));

            // Do not leave the old fatal state behind if another handler touched it.
            this._stopped = false;

            // Repeated identical exceptions are slowed down so a broken event
            // cannot peg a CPU core at 60 exceptions/sec forever.
            var self = this;
            if (count >= 10) {
                setTimeout(function() {
                    if (!self._stopped) self.requestUpdate();
                }, 150);
            } else {
                this.requestUpdate();
            }
        };

        SceneManager.onError = function(event) {
            var error = event && event.error ? event.error : new Error(event && event.message ? event.message : 'Window error');
            if (Guard._isFatal(error) || !this._scene) {
                return _SceneManager_onError.call(this, event);
            }

            Guard._record('async-runtime', error, {
                filename: event && event.filename || null,
                lineno: event && event.lineno || null,
                colno: event && event.colno || null
            });
            Guard._showToast(Guard._message(error));

            // An async callback has already unwound at this point. The active
            // SceneManager loop can simply keep running; intentionally do not
            // call stop(), printError(), or stopAll().
        };
    }

    window.addEventListener('unhandledrejection', function(event) {
        var reason = event && event.reason ? event.reason : new Error('Unhandled promise rejection');
        Guard._record('promise', reason);
        Guard._showToast(Guard._message(reason));
    });
})();
