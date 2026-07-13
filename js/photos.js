// photos.js — compresión de imágenes antes de subir (obligatorio: la Contents API de
// GitHub tiene un límite práctico ~1MB por archivo) y caché local en IndexedDB de las
// imágenes ya descargadas, para poder verlas de nuevo sin conexión.

const Photos = {
  _dbPromise: null,

  _open() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('dd_photos_db', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('photos');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbPromise;
  },

  // Redimensiona/comprime una foto (File/Blob) antes de subirla.
  async compress(file, maxDim = 1280, quality = 0.72) {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) return file;
    let { width, height } = bitmap;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob || file), 'image/jpeg', quality));
  },

  blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  },

  base64ToBlob(base64, mimeType) {
    const bytes = atob(base64.replace(/\n/g, ''));
    const arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
    return new Blob([arr], { type: mimeType });
  },

  async cacheBlob(imageId, blob) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.objectStore('photos').put(blob, imageId);
      tx.oncomplete = () => resolve(imageId);
      tx.onerror = () => reject(tx.error);
    });
  },

  async getCachedBlob(imageId) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', 'readonly');
      const req = tx.objectStore('photos').get(imageId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  },

  async getCachedURL(imageId) {
    const blob = await this.getCachedBlob(imageId);
    return blob ? URL.createObjectURL(blob) : null;
  },

  async deleteCached(imageId) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.objectStore('photos').delete(imageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};
