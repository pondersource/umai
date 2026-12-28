import type { SolidUserProfile } from '@noeldemartin/solid-utils';
import Auth from '@/framework/core/facades/Auth';
import Authenticator from '@/framework/auth/Authenticator';
import type { AuthSession } from '@/framework/auth/Authenticator';

export default class RemoteStorageAuthenticator extends Authenticator {

    private activeWebId: string | null = null;
    private changingUser: Promise<void> = Promise.resolve();

    public async login(): Promise<AuthSession> {
        window.ponderStorage.open();

        return new Promise(resolve => {
            const remove = this.addListener({ onSessionStarted: session => {
                remove();
                resolve(session);
            } });
        });
    }

    public async logout(): Promise<void> {
        window.ponderStorage.disconnect();
        this.activeWebId = null;
        await this.endSession();
    }

    public async fetchUserProfile(webId: string): Promise<SolidUserProfile> {
        const { root } = window.ponderStorage.api;
        const profile = await super.fetchUserProfile(webId);

        // Only the connected Pod can be written, even if the profile lists other storages.
        return {
            ...profile,
            storageUrls: [root],
            writableProfileUrl: profile.writableProfileUrl?.startsWith(root) ? profile.writableProfileUrl : null,
        };
    }

    protected async restoreSession(): Promise<void> {
        await this.initAuthenticatedFetch(window.ponderStorage.fetch);
        window.ponderStorage.onUser(user => this.updateUser(user));
        await this.updateUser(await window.ponderStorage.restore());
    }

    private updateUser(user: SolidUserProfile | null): Promise<void> {
        // The connection reports a restored user twice, and opening a Pod takes several requests.
        const change = this.changingUser.then(() => this.changeUser(user));

        this.changingUser = change.catch(() => undefined);

        return change;
    }

    private async changeUser(user: SolidUserProfile | null): Promise<void> {
        if (user?.webId === this.activeWebId) return;
        const previous = this.activeWebId;
        // The connection only knows the WebID of a Pod, not its name, avatar or type indexes.
        if (user && window.ponderStorage.api.nativeSolidDocuments) user = await this.fetchUserProfile(user.webId);
        this.activeWebId = user?.webId ?? null;
        if (user) await this.startSession({ user, loginUrl: user.webId });
        else if (previous) await Auth.logout(true);
        else await this.endSession();
    }

}
