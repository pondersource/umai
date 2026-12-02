import Components from 'unplugin-vue-components/vite';
import I18n from '@intlify/vite-plugin-vue-i18n';
import Icons from 'unplugin-icons/vite';
import IconsResolver from 'unplugin-icons/resolver';
import Vue from '@vitejs/plugin-vue';
import { defineConfig, loadEnv } from 'vite';
import { execSync } from 'child_process';
import { FileSystemIconLoader } from 'unplugin-icons/loaders';
import { HeadlessUiResolver } from 'unplugin-vue-components/resolvers';
import { resolve } from 'path';
import { VitePWA } from 'vite-plugin-pwa';
import type { Plugin } from 'vite';

import packageJson from './package.json';
import VitePluginSolidClientID from './src/framework/vite-plugin-solid-clientid';
import VitePluginIndexReplacements from './src/framework/vite-plugin-index-replacements/index';

const atomicStyleMarker = '__UMAI_ATOMIC_STYLES__';

function bundleAtomicStyles(): Plugin {
    return {
        name: 'umai-atomic-styles',
        enforce: 'post',
        generateBundle(_, bundle) {
            const assets = Object.values(bundle).filter(asset => asset.type === 'asset' && asset.fileName.endsWith('.css'));
            let css = assets.map(asset => asset.type === 'asset' ? String(asset.source) : '').join('\n');

            for (const asset of Object.values(bundle)) {
                if (asset.type !== 'asset' || !asset.fileName.endsWith('.svg')) {
                    continue;
                }

                const content = Buffer.from(asset.source).toString('base64');
                const url = new RegExp(`url\\(["']?/${asset.fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\)`, 'g');
                css = `:root{--umai-atomic-jsoneditor-icons:url(data:image/svg+xml;base64,${content})}\n`
                    + css.replace(url, 'var(--umai-atomic-jsoneditor-icons)');
                delete bundle[asset.fileName];
            }

            const entry = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.isEntry);

            if (entry?.type !== 'chunk' || !entry.code.includes(JSON.stringify(atomicStyleMarker)) || !css) {
                this.error('The Umai Atomic view requires bundled styles.');
            }

            entry.code = entry.code.replace(JSON.stringify(atomicStyleMarker), () => JSON.stringify(css));
            assets.forEach(asset => delete bundle[asset.fileName]);
            delete bundle['clientid.jsonld'];
        },
    };
}

export default defineConfig(({ mode }) => {
    const isAtomic = mode === 'atomic';

    if (isAtomic) {
        process.env.NODE_ENV ??= 'production';
    }

    const env = loadEnv(mode, process.cwd());
    const domain = env.VITE_APP_DOMAIN ?? (isAtomic ? 'https://umai.pondersource.com' : 'https://umai.noeldemartin.com');
    const version = packageJson.version;
    const sourceUrl = packageJson.repository.replace('github:', 'https://github.com/');
    const sourceCommitHash = isAtomic ? '' : execSync('git rev-parse HEAD').toString();
    const isStaging = process.argv.join(' ').includes('--mode staging');
    const isTesting = process.argv.join(' ').includes('--mode testing');
    const name = isStaging ? 'Umai (Staging)' : 'Umai';

    return {
        plugins: [
            Vue({ reactivityTransform: true }),
            I18n({ include: resolve(__dirname, './src/lang/**/*.yaml') }),
            !isAtomic && VitePWA({
                registerType: 'autoUpdate',
                manifest: {
                    name,
                    short_name: name,
                    description: 'Your favorite recipes manager',
                    theme_color: '#ffffff',
                    icons: [
                        {
                            src: 'android-chrome-192x192.png',
                            sizes: '192x192',
                            type: 'image/png',
                        },
                        {
                            src: 'android-chrome-512x512.png',
                            sizes: '512x512',
                            type: 'image/png',
                        },
                    ],
                },
            }),
            !isAtomic && VitePluginIndexReplacements({ baseUrl: domain }),
            VitePluginSolidClientID({
                name: 'Umai',
                logoPublicPath: '/android-chrome-512x512.png',
                domain,
            }),
            Icons({
                customCollections: {
                    app: FileSystemIconLoader('./src/assets/icons'),
                },
                iconCustomizer(_, icon, props) {
                    if (icon === 'umai') {
                        props.width = '1.2em';
                        props.height = `${(1.2 * 369) / 1047}em`;
                    }
                },
            }),
            Components({
                resolvers: [
                    HeadlessUiResolver(),
                    IconsResolver({ customCollections: ['app'] }),
                ],
                dirs: [
                    'src/assets/icons',
                    'src/components',
                    'src/routing/pages',
                ],
                dts: false,
                deep: true,
            }),
            isAtomic && bundleAtomicStyles(),
            {
                name: 'jsonld',
                transform: (code, id) => id.endsWith('.jsonld') ? `export default ${code}` : null,
            },
        ],
        publicDir: isAtomic ? false : undefined,
        resolve: {
            alias: {
                '@': resolve(__dirname, './src'),
                '/src/main.ts': isTesting
                    ? '/src/main.testing.ts'
                    : '/src/main.ts',
            },
        },
        build: {
            minify: 'terser',
            ...(isAtomic ? { outDir: 'atomic-dist', assetsInlineLimit: 80_000 } : {}),
            rollupOptions: isAtomic ? {
                input: resolve(__dirname, 'src/atomic/view.ts'),
                preserveEntrySignatures: 'strict',
                output: { inlineDynamicImports: true, entryFileNames: 'umai-0.2.0.js' },
            } : {
                input: {
                    main: resolve(__dirname, 'index.html'),
                    404: resolve(__dirname, '404.html'),
                },
            },
            terserOptions: {
                // Needed for image-blob-reduce
                // See https://github.com/nodeca/image-blob-reduce#known-issues
                compress: { evaluate: false },

                // Needed to display Error titles in reports
                // See src/components/modals/ErrorReportModal.vue
                keep_classnames: /Error$/,
                keep_fnames: /Error$/,
            },
        },
        define: {
            __UMAI_ATOMIC_BUILD__: JSON.stringify(isAtomic),
            'process.env': {
                VUE_APP_VERSION: version,
                VUE_APP_SOURCE_URL: sourceUrl,
                VUE_APP_SOURCE_COMMIT_HASH: sourceCommitHash,
            },
        },
    };
});
