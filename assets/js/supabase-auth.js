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
  let sessionEpoch = 0;

  function message(text, kind = '') {
    status.textContent = text;
    status.dataset.kind = kind;
  }

  function showSignedOut(text = 'Ready to sign in.', kind = '') {
    userPanel.hidden = true;
    byId('auth-name').textContent = '';
    byId('auth-access').textContent = '';
    signOut.hidden = true;
    byId('live-portal-link').hidden = true;
    signIn.hidden = false;
    signIn.disabled = !client;
    busy = false;
    message(text, kind);
  }

  function showVerified(user, context = null, pendingApplication = false) {
    // Metadata is display-only, never used to decide what the user may access.
    const meta = user.user_metadata || {};
    byId('auth-name').textContent = meta.full_name || meta.name || meta.preferred_username || 'Discord user';
    byId('auth-access').textContent = pendingApplication ? 'Application submitted — awaiting review' : context?.state || 'Access not verified';
    const isAdmin=context?.state==='Administrator' && context.roles?.some(r=>r.id==='administrator' && r.scope_element_id===null);
    const canOpen=isAdmin || context?.state==='Member';
    const canApply=['Applicant','Returning'].includes(context?.state);
    const portalLink=byId('live-portal-link');
    portalLink.hidden=!(canOpen||canApply);
    portalLink.href=canApply?'apply.html':'portal.html';
    portalLink.textContent=canApply?(pendingApplication?'View application status':'Apply or return'):'Open live portal';
    byId('auth-access-detail').textContent = context
      ? canOpen ? 'Your account is verified. Open the personnel portal.' : canApply ? (pendingApplication ? 'Your application has been submitted and is awaiting review. You do not need to apply again.' : 'Apply as a new member or request access to an existing dossier.') : 'Your account is verified. Access is not yet available.'
      : 'Discord sign-in succeeded, but portal access could not be verified. Contact an administrator.';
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
        if (event === 'SIGNED_OUT') { sessionEpoch++; showSignedOut('Signed out.'); }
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
      const request = sessionEpoch;
      let context = null;
      try {
        const result = await client.rpc('sob_get_access_context');
        if (!result.error && ['Administrator','Member','Applicant','Returning'].includes(result.data?.state)
            && Array.isArray(result.data.roles)) context = result.data;
      } catch { /* Keep verified sign-in visible, but never infer permissions. */ }
      // Check only the signed-in applicant's own intake state. A failed lookup
      // must never be interpreted as a submitted application or grant access.
      let pendingApplication = false;
      if (['Applicant','Returning'].includes(context?.state)) {
        try {
          const intake = await client.rpc('sob_recruitment',{p_action:'intake',p_data:{}});
          pendingApplication = !intake.error && intake.data?.application?.state === 'Pending';
        } catch { /* Preserve the normal application link if status is unavailable. */ }
      }
      if (request !== sessionEpoch) return;
      showVerified(user, context, pendingApplication);
      // Only route after a fresh OAuth callback; Account remains accessible.
      if (hadCode && ['Applicant','Returning'].includes(context?.state)) window.location.replace('apply.html');
    } catch {
      clearCallbackParameters();
      showSignedOut('Unable to verify the authentication connection. Please retry.', 'error');
    }
  }

  start();
})();
