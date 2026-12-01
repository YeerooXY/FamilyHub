const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const wwwroot = path.join(__dirname, '../clients/FamilyHub.App/wwwroot');
const read = name => fs.readFileSync(path.join(wwwroot, name), 'utf8');
const nativeAppScripts = Array.from(read('index.html').matchAll(/<script src="(app(?:-[^"]+)?\.js)"><\/script>/g), match => match[1]);

async function addNativeAppScripts(page) {
    for (const name of nativeAppScripts) await page.addScriptTag({ content: read(name) });
}

function runNativeAppScripts(globals) {
    const context = vm.createContext({
        addEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        requestAnimationFrame() {},
        customElements: { define() {} },
        HTMLElement: class {},
        setInterval() {},
        ...globals
    });
    context.window = context;
    for (const name of nativeAppScripts) vm.runInContext(read(name), context, { filename: name });
    return context.window.familyhub;
}

module.exports = { nativeAppScripts, addNativeAppScripts, runNativeAppScripts };
