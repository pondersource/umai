// Workaround for https://github.com/facebook/jest/issues/12183
jest.mock('@/framework/core/services/AppService.ts', () => class AppService {});
jest.mock('@/framework/core/services/LangService.ts', () => class LangService {});
jest.mock('@/framework/core/services/UIService.ts', () => class UIService {});

import { bootSolidModels } from 'soukai-solid';
import { createStore } from 'vuex';
import { fakeContainerUrl, fakeDocumentUrl, fakeResourceUrl } from '@noeldemartin/testing';
import { InMemoryEngine, bootModels, setEngine } from 'soukai';
import { FakeResponse, FakeServer, mock } from '@noeldemartin/utils';
import type { EngineDocument } from 'soukai';
import type { SolidUserProfile } from '@noeldemartin/solid-utils';

import Auth from '@/framework/core/facades/Auth';
import AuthMock from '@/framework/core/facades/Auth.mock';
import Browser from '@/framework/core/facades/Browser';
import Cloud from '@/framework/core/facades/Cloud';
import CloudMock from '@/framework/core/facades/Cloud.mock';
import Events from '@/framework/core/facades/Events';
import EventsService from '@/framework/core/services/EventsService';
import Store from '@/framework/core/facades/Store';
import type AuthService from '@/framework/core/services/AuthService';
import type BrowserService from '@/framework/core/services/BrowserService';
import type CloudService from '@/framework/core/services/CloudService';

import CookbookService from '@/services/CookbookService';
import Recipe from '@/models/Recipe';
import RecipesList from '@/models/RecipesList';

describe('Cookbook Service', () => {

    let server: FakeServer;
    let engine: InMemoryEngine;
    let cookbook: CookbookService;
    let sync: jest.Mock;

    beforeEach(async () => {
        server = new FakeServer();
        engine = new InMemoryEngine();
        cookbook = new CookbookService();
        sync = jest.fn();

        setEngine(engine);
        bootSolidModels();
        bootModels({ Recipe, RecipesList });

        AuthMock.use(server.fetch);
        CloudMock.use();
        Store.setInstance(createStore({}));
        Browser.setInstance(mock());

        await cookbook.launch();
    });

    it('Updates public listing for existing empty public list', async () => {
        // Arrange
        const recipesContainerUrl = fakeContainerUrl();
        const recipe = new Recipe({
            url: fakeResourceUrl({ containerUrl: recipesContainerUrl }),
            name: 'Ramen',
        }, true);
        const listDocumentUrl = fakeDocumentUrl();
        const listUrl = fakeResourceUrl({ documentUrl: listDocumentUrl });
        const publicTypeIndexUrl = fakeResourceUrl();

        AuthMock.mockUser({ publicTypeIndexUrl });
        Recipe.collection = recipesContainerUrl;

        engine.database[recipesContainerUrl] = {
            [recipe.requireDocumentUrl()]: { '@graph': [recipe.toJsonLD()] } as EngineDocument,
        };

        server.respond(publicTypeIndexUrl, FakeResponse.success(`
            <> a <http://www.w3.org/ns/solid/terms#TypeIndex> .

            <#public-list>
                a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
                <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/ItemList>;
                <http://www.w3.org/ns/solid/terms#instance> <${listUrl}>.
        `));
        server.respond(listDocumentUrl, FakeResponse.success(
            `
                <#it>
                    a <https://schema.org/ItemList>;
                    <https://schema.org/name> "Public Recipes" .
            `,
            { 'WAC-Allow': 'public="read"' },
        ));
        server.respond(listDocumentUrl, FakeResponse.success());
        server.respond(listDocumentUrl, FakeResponse.success());

        // Act
        await cookbook.updatePublicRecipeListing(recipe, true);

        // Assert
        expect(server.getRequests()).toHaveLength(4);
        expect(server.getRequest('GET', listDocumentUrl)?.headers).toEqual({ Accept: 'text/turtle' });
        expect(server.getRequest('PATCH', listDocumentUrl)?.body).toEqualSparql(`
            INSERT DATA {
                <#it> <https://schema.org/itemListElement> <#[[list-item][%uuid%]]> .

                <#[[list-item][%uuid%]]>
                    a <https://schema.org/ListItem> ;
                    <https://schema.org/item> <${recipe.url}> .
            }
        `);

        const freshRecipe = await recipe.fresh();
        expect(freshRecipe.listUrls).toEqual([listUrl]);
    });

    it('Opens the remote cookbook when a session starts after booting', async () => {
        // Arrange
        const cookbookUrl = fakeContainerUrl();
        const privateTypeIndexUrl = fakeResourceUrl();

        await launchWithoutSession();
        expect(cookbook.isLocal).toBe(true);

        server.respond(privateTypeIndexUrl, FakeResponse.success(`
            <> a <http://www.w3.org/ns/solid/terms#TypeIndex> .

            <#recipes>
                a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
                <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/Recipe>;
                <http://www.w3.org/ns/solid/terms#instanceContainer> <${cookbookUrl}>.
        `));
        server.respond(cookbookUrl, FakeResponse.success(`
            <> a <http://www.w3.org/ns/ldp#Container> .
        `));

        // Act
        await startSession({ privateTypeIndexUrl });

        // Assert
        expect(cookbook.created).toBe(true);
        expect(cookbook.remoteCookbookUrl).toEqual(cookbookUrl);
        expect(sync).toHaveBeenCalledTimes(1);
    });

    it('Asks to create a cookbook when a session without one starts after booting', async () => {
        // Arrange
        await launchWithoutSession();
        expect(cookbook.created).toBe(true);

        // Act
        await startSession({ privateTypeIndexUrl: undefined, publicTypeIndexUrl: undefined });

        // Assert
        expect(cookbook.created).toBe(false);
        expect(cookbook.isLocal).toBe(true);
        expect(sync).not.toHaveBeenCalled();
    });

    async function launchWithoutSession(): Promise<void> {
        Auth.setInstance(mock<AuthService>({ isLoggedIn: () => false } as Partial<AuthService>));
        Browser.setInstance(mock<BrowserService>({ supportsIndexedDB: true }));
        Cloud.setInstance(mock<CloudService>({ startupSync: true, sync }));
        Events.setInstance(new EventsService());
        Object.assign(engine, { getCollections: async () => [] });
        Recipe.collection = 'solid://recipes/';

        localStorage.clear();

        cookbook = new CookbookService();
        await cookbook.launch('cookbook');
    }

    async function startSession(user: Partial<SolidUserProfile>): Promise<void> {
        AuthMock.use(server.fetch);
        AuthMock.mockUser(user);

        const authenticator = AuthMock.requireAuthenticator();

        await Events.emit('login', { authenticator, loginUrl: '', user: AuthMock.requireUser() });
    }

});
