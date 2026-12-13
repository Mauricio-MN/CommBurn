// Android template only: loaded after app.js to provide the native save hook. Desktop never loads this file.
// Native WebViews cannot download blobs; saved files go to the share sheet instead.
globalThis.commburnNativeShare = async (contents, filename) => {
  const capacitor = globalThis.Capacitor;
  const { uri } = await capacitor.nativePromise("Filesystem", "writeFile", {
    path: filename,
    data: contents,
    directory: "CACHE",
    encoding: "utf8"
  });
  await capacitor.nativePromise("Share", "share", { title: filename, files: [uri] });
};

