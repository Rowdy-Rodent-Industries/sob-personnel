'use strict';

// Verify Discord identity and read the server-assigned account context.
// No direct personnel table access or role grants are made by this page.
(() => {
  const config = window.SOB_SUPABASE_CONFIG;
  const byId = id => document.getElementById(id);
  const signIn = byId('discord-sign-in');
  const signOut = byId('discord-sign-out');
  const userPanel = byId('auth-user');
  const status = byId('auth-status');
  let client = null;
  let busy = false;

  function message(text, kind = '') {
    status.textContent = text;
    status.dataset.kind = kind;
  }

  function showSignedOut(text = 'Ready to sign in.', kind = '') {
    userPanel.hidden = true;
    byId('auth-name').textContent = '';
    byId('auth-id').textContent = '';
    byId('auth-access').textContent = '';
    byId('auth-roles').textContent = '';
    signOut.hidden = true;
    byId('live-portal-link').hidden = true;
    signIn.hidden = false;
    signIn.disabled = !client;
    busy = false;
    message(text, kind);
  }

  function showVerified(user, context = null) {
    // Metadata is display-only, never used to decide what the user may access.
    const meta = user.user_metadata || {};
    byId('auth-name').textContent = meta.full_name || meta.name || meta.preferred_username || 'Discord user';
    byId('auth-id').textContent = user.id;
    byId('auth-access').textContent = context?.state || 'Account linking not configured';
    byId('auth-roles').textContent = Array.isArray(context?.roles) && context.roles.length
      ? context.roles.map(r => r.name + (r.scope_element_id ? ' · ' + r.scope_element_id : '')).join(', ')
      : 'None';
    const isAdmin=context?.state==='Administrator' && context.roles?.some(r=>r.id==='administrator' && r.scope_element_id===null);
    byId('live-portal-link').hidden=!isAdmin;
    byId('auth-access-detail').textContent = context
      ? isAdmin ? 'Your administrator account is verified. Open the live read-only ORBAT and personnel directory after installing migration 003.' : 'Your account is verified. Additional portal features will be enabled in a future migration.'
      : 'Discord sign-in succeeded, but the account-linking migration could not be verified. Ask the site administrator to check migration 002.';
    userPanel.hidden = false;
    signIn.hidden = true;
    signIn.disabled = true;
    signOut.hidden = false;
    signOut.disabled = false;
    busy = false;
    message(context ? 'Discord authentication and portal access verified.' : 'Discord authentication verified; account access not yet verified.', context ? 'success' : '');
  }

  function clearCallbackParameters() {
    const url = new URL(window.location.href);
    const hash = new URLSearchParams(url.hash.slice(1));
    const keys = ['code', 'error', 'error_code', 'error_description', 'access_token', 'refresh_token', 'provider_token', 'provider_refresh_token', 'token_type', 'expires_in', 'expires_at'];
    if (keys.some(k => url.searchParams.has(k) || hash.has(k))) {
      // Do not leave OAuth codes or tokens in the visible URL/history.
      for (const k of keys) {
        url.searchParams.delete(k);
        hash.delete(k);
      }
      url.hash = '';
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }

  signIn.addEventListener('click', async () => {
    if (!client || busy) return;
    busy = true;
    signIn.disabled = true;
    message('Opening Discord authorization…');
    try {
      const {error} = await client.auth.signInWithOAuth({
        provider: 'discord',
        options: {redirectTo: config.redirectUrl}
      });
      if (error) showSignedOut('Discord sign-in could not start. Check the provider settings and try again.', 'error');
    } catch {
      showSignedOut('Could not connect to the authentication service. Please try again.', 'error');
    }
  });

  signOut.addEventListener('click', async () => {
    if (!client || busy) return;
    busy = true;
    signOut.disabled = true;
    message('Signing out…');
    try {
      const {error} = await client.auth.signOut({scope: 'local'});
      showSignedOut(error ? 'Signed out locally. The server could not confirm revocation.' : 'Signed out.', error ? 'error' : '');
    } catch {
      // Avoid falsely claiming the session was revoked on a thrown exception.
      signOut.disabled = false;
      busy = false;
      message('Sign-out could not be confirmed. Retry or close this tab.', 'error');
    }
  });

  async function start() {
    const initialUrl = new URL(window.location.href);
    const initialHash = new URLSearchParams(initialUrl.hash.slice(1));
    const callbackError = initialUrl.searchParams.has('error') || initialHash.has('error');
    const hadCode = initialUrl.searchParams.has('code') || initialHash.has('access_token');
    if (!config || !window.supabase?.createClient) {
      clearCallbackParameters();
      showSignedOut('Authentication library failed to load. Refresh the page or check your connection.', 'error');
      return;
    }
    // PKCE verifier and session remain in this tab's sessionStorage across the
    // OAuth round trip, not in the fictional app's persistent localStorage.
    try {
      client = window.supabase.createClient(config.url, config.publishableKey, {
        auth: {
          flowType: 'pkce',
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
          storage: window.sessionStorage,
          storageKey: 'sob-personnel-auth-v1'
        }
      });
      client.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') showSignedOut('Signed out.');
      });
      const {data, error} = await client.auth.getSession();
      clearCallbackParameters();
      if (callbackError || error || (hadCode && !data?.session)) {
        showSignedOut('Authentication was cancelled or could not be completed. Start Discord sign-in again in this tab.', 'error');
        return;
      }
      if (!data?.session) {
        showSignedOut();
        return;
      }
      // Fetch the account from Supabase Auth rather than trusting stored user
      // metadata as proof of authentication.
      const verified = await client.auth.getUser();
      if (verified.error || !verified.data?.user) {
        showSignedOut('Unable to verify this session. Please sign in again.', 'error');
        return;
      }
      const user = verified.data.user;
      if (!user.identities?.some(identity => identity.provider === 'discord')) {
        await client.auth.signOut({scope: 'local'});
        showSignedOut('Use a Discord account to sign into the SOB portal.', 'error');
        return;
      }
      // No role or account ID is supplied by the client. The RPC uses auth.uid()
      // and a verified provider identity; its response is for display only.
      let context = null;
      try {
        const result = await client.rpc('sob_get_access_context');
        if (!result.error && ['Administrator','Member','Applicant','Returning'].includes(result.data?.state)
            && Array.isArray(result.data.roles)) context = result.data;
      } catch { /* Keep verified sign-in visible, but never infer permissions. */ }
      showVerified(user, context);
    } catch {
      clearCallbackParameters();
      showSignedOut('Unable to verify the authentication connection. Please retry.', 'error');
    }
  }

  start();
})();
