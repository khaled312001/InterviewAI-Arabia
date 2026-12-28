/**
 * What this build may offer.
 *
 * Apple requires digital goods to be sold through its own in-app purchase, and
 * asks apps not to point at another way to pay. The iPhone build therefore
 * shows the balance and what an account can use, and leaves prices, plans and
 * links to the store page out. Android and web are unchanged.
 */

import { Platform } from 'react-native';

export const SHOWS_STORE = Platform.OS !== 'ios';

/**
 * An iPhone app that signs people in with Google must offer Sign in with Apple
 * beside it. Until it does, the iPhone build uses email and password; an
 * account made with Google gets a password through "Forgot password".
 */
export const OFFERS_GOOGLE_SIGN_IN = Platform.OS !== 'ios';
