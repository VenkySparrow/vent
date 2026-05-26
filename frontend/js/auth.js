// ── Authentication & Role-Based Access ──

// Roles: owner > admin > member
// owner  — full access: dashboard, servers, billing, sync, AWS accounts, user management
// admin  — dashboard, servers, billing, sync, AWS accounts (no user management)
// member — read only: dashboard, servers, billing (no sync, no edit, no settings)

var USER_ROLE = localStorage.getItem('iha_user_role') || 'member';
var USER_NAME = localStorage.getItem('iha_user_name') || '';

function canDo(action) {
  var perms = {
    sync:        ['owner', 'admin'],
    edit_server: ['owner', 'admin'],
    aws_account: ['owner', 'admin'],
    settings:    ['owner', 'admin'],
    manage_users:['owner'],
  };
  return (perms[action] || []).includes(USER_ROLE);
}

function checkAdminSession() {
  try {
    if (sessionStorage.getItem(CONFIG.ADMIN_SESSION_KEY) === '1') {
      IS_ADMIN = USER_ROLE !== 'member';
    } else {
      window.location.replace('login.html');
    }
  } catch(e) {
    window.location.replace('login.html');
  }
}

function setAdminSession(v) {
  try {
    if (v) sessionStorage.setItem(CONFIG.ADMIN_SESSION_KEY, '1');
    else   sessionStorage.removeItem(CONFIG.ADMIN_SESSION_KEY);
  } catch(e) {}
}

function applyRoleUI() {
  // Sync Now — owner/admin only
  var syncBtn = document.getElementById('btnSyncNow');
  if (syncBtn) syncBtn.style.display = canDo('sync') ? '' : 'none';

  // Settings button in sidebar — owner/admin only
  var settingsBtn = document.getElementById('btnSettings');
  if (settingsBtn) settingsBtn.style.display = canDo('settings') ? '' : 'none';

  // Show user name + role badge in topbar avatar
  var avatar = document.querySelector('.aws-user-avatar');
  if (avatar) {
    var roleColors = { owner: '#7c3aed', admin: '#0369a1', member: '#374151' };
    var initials = USER_NAME ? USER_NAME.charAt(0).toUpperCase() : 'U';
    avatar.textContent = initials;
    avatar.title = USER_NAME + ' (' + USER_ROLE + ')';
    avatar.style.background = roleColors[USER_ROLE] || '#374151';
  }
}

function setAdminUI(isAdmin) {
  IS_ADMIN = isAdmin;
  applyRoleUI();
  renderContent(activeTab);
  refreshHeader();
  refreshKPI();
  refreshTabs();
}

function setupAdminLogin() {
  document.getElementById('btnAdminLogin').addEventListener('click', function() {
    if (IS_ADMIN) {
      setAdminSession(false);
      AUTH.clear();
      localStorage.removeItem('iha_user_role');
      localStorage.removeItem('iha_user_name');
      window.location.replace('login.html');
    }
  });
}
