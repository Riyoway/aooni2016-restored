/*:
 * @plugindesc Prevents the RPG Maker MV async bitmap-load race that can crash with "Cannot read properties of null (reading 'width')".
 * @author Ao Oni 2016 Restored
 *
 * @help
 * A bitmap may finish loading after a Sprite has already cleared or replaced it.
 * Ignore that stale callback instead of reading width/height from a null bitmap.
 */
(function() {
    'use strict';

    Bitmap.prototype._callLoadListeners = function() {
        while (this._loadListeners.length > 0) {
            var listener = this._loadListeners.shift();
            listener(this);
        }
    };

    var _Sprite_onBitmapLoad = Sprite.prototype._onBitmapLoad;
    Sprite.prototype._onBitmapLoad = function(loadedBitmap) {
        if (!this._bitmap || (loadedBitmap && loadedBitmap !== this._bitmap)) {
            return;
        }
        _Sprite_onBitmapLoad.call(this);
    };

    var _TilingSprite_onBitmapLoad = TilingSprite.prototype._onBitmapLoad;
    TilingSprite.prototype._onBitmapLoad = function(loadedBitmap) {
        if (!this._bitmap || (loadedBitmap && loadedBitmap !== this._bitmap)) {
            return;
        }
        _TilingSprite_onBitmapLoad.call(this);
    };
})();
