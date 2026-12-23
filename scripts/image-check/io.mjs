// Same-image check: opening, saving and closing images in PixInsight.
export function pixinsightIo(ctx) {
  const js = async (code) => { const r = await ctx.pjsr(code); if (r.status === 'error') throw new Error(r.error?.message || 'script error'); return r.outputs?.consoleOutput; };
  return {
    js, list: () => ctx.listImages(),
    open: (f, id) => js(`var ws=ImageWindow.open('${f}'); for (var i=1;i<ws.length;i++) ws[i].forceClose(); ws[0].mainView.id='${id}'; 'ok';`),   // also closes crop masks
    save: (id, f) => js(`var w=ImageWindow.windowById('${id}'), p='${f}'; if (w.isNull) throw new Error('no image ${id}'); if (File.exists(p)) File.remove(p); w.saveAs(p,false,false,false,false); w.mainView.id='${id}'; 'ok';`),
    /** Images are compared as 32-bit numbers; a JPEG opens with 8. */
    toFloat: id => js(`var w=ImageWindow.windowById('${id}'); if (w.isNull) throw new Error('no image ${id}'); w.setSampleFormat(32, true); 'ok';`),
    closeAll: async () => { for (const i of await ctx.listImages()) await js(`var w=ImageWindow.windowById('${i.id}'); if (!w.isNull) w.forceClose(); 'ok';`); },
  };
}
