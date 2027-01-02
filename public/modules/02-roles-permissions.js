// Loads every module's data. If a page file did not arrive (weak signal, or the server restarting while the page loaded), the loader is missing:
// reload once by ourselves instead of showing "loadAllAppData is not defined"; a second failure shows a plain message.
async function runLoadAllAppData(){
  if(typeof loadAllAppData === 'function'){ try{ sessionStorage.removeItem('rgv_boot_retry'); }catch(e){} return loadAllAppData(); }
  let tried = false;
  try{ tried = sessionStorage.getItem('rgv_boot_retry') === '1'; sessionStorage.setItem('rgv_boot_retry', '1'); }catch(e){}
  if(!tried){ location.reload(); await new Promise(function(){}); }
  throw new Error('The page did not finish loading. Please check your signal and refresh.');
}

const CUSTOM_ROLES_KEY = "custom-roles";
  // Categories mirror the sidebar's own section headers (Overview/Academics/
  // Communication/Finance/Staff/Facilities/Reports/Configuration) so the
  // matrix reads as a direct map of "what shows up in the sidebar", not a
  // separate taxonomy an admin has to learn. Modules with a `parent` are
  // rendered nested under that parent row in the matrix; when a role has no
  // explicit choice saved for a sub-module, access falls back to its parent's
  // permission (see getResultTabAccess / getAccountingTabAccess / etc. below)
  // so nothing that used to work silently breaks the moment a sub-module is
  // introduced. `hidden:true` marks a legacy key kept only as that fallback
  // target — it no longer gets its own row in the matrix.
  const PERMISSION_MODULES = [
    { key:'dashboard',   label:'Dashboard',          icon:'📊', category:'Overview' },
    { key:'insights',    label:'Smart Insights',     icon:'💡', category:'Overview' },
    { key:'dashboard_today', label:'Today at a glance (attendance, staff, fees today, waiting for you)', icon:'☀️', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_office_today', label:'Today at the office (fees today, notices waiting, attendance not yet marked) - tick for the Office Assistant, the Accountant, or both', icon:'🗂️', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_headcount', label:'Live Headcount card (total strength, boys / girls)', icon:'👥', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_quickaccess', label:'Quick Access shortcuts', icon:'⚡', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_fee_totals', label:'Fee totals (expected, collected, discount, receivable)', icon:'💰', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_fee_overview', label:'Collection overview ("Where the Money Stands")', icon:'🎯', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_fee_category', label:'Fee category breakdown (Tuition, Bus, Stock, Hostel)', icon:'🍩', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_students', label:'Student demographics (class, gender, section, category)', icon:'🎓', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_fee_trend', label:'Fee collection trend (last 6 months)', icon:'📈', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_attendance_trend', label:'Attendance trend (last 6 months)', icon:'📋', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },
    { key:'dashboard_payments', label:'Recent payment history', icon:'🧾', category:'Overview', parent:'dashboard', isNew:true, viewOnly:true },

    { key:'approvals_decided', label:'Approvals centre: Decided list (View = read what was approved or rejected, who decided and when). Approving leave, deletions, refunds and fee discounts stays Admin / Principal only', icon:'✅', category:'Overview', isNew:true, viewOnly:true },
    { key:'admissions',  label:'Manage Student',     icon:'🎓', category:'Academics' },
    { key:'attendance',  label:'Student Attendance',  icon:'📋', category:'Academics' },
    { key:'attendance_reports',     label:'Attendance Reports',  icon:'📊', category:'Academics', parent:'attendance', isNew:true },
    { key:'attendance_holidays',    label:'Holidays',            icon:'🏖️', category:'Academics', parent:'attendance', isNew:true },
    { key:'attendance_settings',    label:'Attendance Settings (sessions, rules)', icon:'⚙️', category:'Academics', parent:'attendance', isNew:true },
    { key:'attendance_low',         label:'Low Attendance list', icon:'⚠️', category:'Academics', parent:'attendance', isNew:true },
    { key:'attendance_corrections', label:'Corrections (approve or reject)', icon:'✏️', category:'Academics', parent:'attendance', isNew:true },
    { key:'subjects',    label:'Manage Subjects',    icon:'📘', category:'Academics' },
    { key:'exams',       label:'Manage Exams',       icon:'📝', category:'Academics' },
    { key:'exams_definitions', label:'Exam Types & Definitions', icon:'🗂️', category:'Academics', parent:'exams', isNew:true },
    { key:'exams_marks',        label:'Marks Entry',          icon:'✍️', category:'Academics', parent:'exams', isNew:true },
    { key:'exams_entrystatus',  label:'Marks Entry Status',   icon:'📶', category:'Academics', parent:'exams', isNew:true },
    { key:'exams_results',      label:'Results Summary',      icon:'📊', category:'Academics', parent:'exams', isNew:true },
    { key:'exams_schedule',     label:'Exam Schedule (teachers see their own class and subjects)', icon:'🗓️', category:'Academics', parent:'exams', isNew:true },
    { key:'exams_holidays',     label:'Exam Holidays',        icon:'📅', category:'Academics', parent:'exams', isNew:true },
    { key:'result',      label:'Result',             icon:'🏆', category:'Academics' },
    { key:'result_admitcards',   label:'Admit Cards',           icon:'🪪', category:'Academics', parent:'result', isNew:true },
    { key:'result_roomallotment', label:'Room Allotment',       icon:'🚪', category:'Academics', parent:'result', isNew:true },
    { key:'result_progress',     label:'Progress Reports',      icon:'📄', category:'Academics', parent:'result', isNew:true },
    { key:'result_consolidated', label:'Consolidated Report',   icon:'📊', category:'Academics', parent:'result', isNew:true },
    { key:'result_yearend',      label:'Year-End Marks Cards',  icon:'🎓', category:'Academics', parent:'result', isNew:true },
    { key:'result_examtemplates', label:'Report Periods',       icon:'🧩', category:'Academics', parent:'result', isNew:true },
    { key:'result_grading',      label:'Grading',               icon:'🎯', category:'Academics', parent:'result', isNew:true },
    { key:'result_templates',    label:'Report Templates',      icon:'🗂️', category:'Academics', parent:'result', isNew:true },
    { key:'timetable',   label:'Timetable',          icon:'🗓️', category:'Academics' },
    { key:'timetable_class',    label:'Class Timetable (edit)', icon:'📅', category:'Academics', parent:'timetable', isNew:true },
    { key:'timetable_teacher',  label:'Teacher View',           icon:'🧑‍🏫', category:'Academics', parent:'timetable', isNew:true },
    { key:'timetable_periods',  label:'Periods Setup',          icon:'⏰', category:'Academics', parent:'timetable', isNew:true },
    { key:'syllabus',    label:'Syllabus & Homework', icon:'📔', category:'Academics' },
    { key:'syllabus_tracker',  label:'Syllabus Tracker', icon:'📖', category:'Academics', parent:'syllabus', isNew:true },
    { key:'syllabus_homework', label:'Homework',         icon:'📝', category:'Academics', parent:'syllabus', isNew:true },
    { key:'promotransfer', label:'Promotion & Transfer', icon:'🔀', category:'Academics' },
    { key:'promo_promote',  label:'Promote Students',  icon:'⬆️', category:'Academics', parent:'promotransfer', isNew:true },
    { key:'promo_section', label:'Change Section', icon:'🔀', category:'Academics', parent:'promotransfer', isNew:true },
    { key:'promo_transfer', label:'Transfer Students', icon:'🔁', category:'Academics', parent:'promotransfer', isNew:true },
    { key:'promo_approvals', label:'Approve Requests', icon:'✅', category:'Academics', parent:'promotransfer', isNew:true },

    { key:'parentdesk',  label:'Parent Desk (also needs Manage Student: View)', icon:'🧑‍🏫', category:'Communication' },
    { key:'parentdesk_fees',      label:'Fees card: dues and recent payments (needs Manage Fee to collect)', icon:'💰', category:'Communication', parent:'parentdesk', isNew:true, viewOnly:true },
    { key:'parentdesk_academics', label:'Attendance and marks cards', icon:'📅', category:'Communication', parent:'parentdesk', isNew:true, viewOnly:true },
    { key:'parentdesk_messages',  label:'Messages card: parent inbox and notices sent to the family', icon:'✉️', category:'Communication', parent:'parentdesk', isNew:true, viewOnly:true },
    { key:'parentdesk_log',       label:'Desk log: calls, visits, complaints (Create = add, Edit = mark done)', icon:'📒', category:'Communication', parent:'parentdesk', isNew:true },
    { key:'parentdesk_remind',    label:'Remind the parent (Create = send or schedule, Delete = cancel)', icon:'🔔', category:'Communication', parent:'parentdesk', isNew:true },
    { key:'parentdesk_inputs',    label:'Inputs to teachers (Create = send, Delete = withdraw)', icon:'🎯', category:'Communication', parent:'parentdesk', isNew:true },
    { key:'announcements', label:'Communications',    icon:'📣', category:'Communication' },
    { key:'comms_compose',  label:'Compose & Send',    icon:'✍️', category:'Communication', parent:'announcements', isNew:true },
    { key:'comms_log',      label:'Message Log',       icon:'🗂️', category:'Communication', parent:'announcements', isNew:true },
    { key:'inbox',       label:'Inbox',              icon:'📥', category:'Communication', isNew:true },
    { key:'inbox_leave', label:'Parent Leave Notes (View = see notes · Approve = approve / decline; a class teacher sees only their own class)', icon:'🗓️', category:'Communication', parent:'inbox', isNew:true },
    { key:'inbox_certificates', label:'Certificate Requests (View = see requests · Approve = mark ready / decline; Admin and Principal can by default)', icon:'📄', category:'Communication', parent:'inbox', isNew:true },
    { key:'inbox_ptm', label:'PTM Booking (View = see meetings · Edit = set up and open meetings · Approve = mark came / did not come; a class teacher sees only their own class)', icon:'👪', category:'Communication', parent:'inbox', isNew:true },
    { key:'inbox_library', label:'Library Book Requests (View = see requests · Approve = mark ready / decline / collected; Admin and Principal can by default)', icon:'📚', category:'Communication', parent:'inbox', isNew:true },
    { key:'noticeboard', label:'Notice Board',         icon:'📌', category:'Communication' },
    { key:'noticeboard_post',     label:'Post / Edit Notices', icon:'✍️', category:'Communication', parent:'noticeboard', isNew:true },
    { key:'noticeboard_headings', label:'Manage Headings',     icon:'🏷️', category:'Communication', parent:'noticeboard', isNew:true },
    { key:'noticeboard_website',  label:'Publish to Public Website', icon:'🌐', category:'Communication', parent:'noticeboard', isNew:true },
    { key:'websiteinquiries', label:'Website Inquiries (Website → Enquiries tab)', icon:'🌐', category:'Website' },
    { key:'websitegallery', label:'Website Gallery & Content (Website → Home, Pages, Policies, Gallery tabs)', icon:'🖼️', category:'Website' },
    { key:'contactvendor', label:'Contact Vendor',   icon:'✉️', category:'Communication' },

    { key:'managefee',   label:'Manage Fee',         icon:'💰', category:'Finance' },
    { key:'managefee_collection', label:'Fee Collection & Receipts', icon:'💳', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_joining',    label:'Mid-year joiners (Edit = change the rule and the months billed for a child who joined during the year)', icon:'📅', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_refunds',    label:'Fee Refunds (Create = request · Approve = approve/reject · Delete = cancel requests · Print = vouchers)', icon:'💸', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_reports',    label:'Reports & Day Book (Approve = close/reopen day · Print = export)', icon:'📊', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_structure',  label:'Fee Structure',             icon:'🏗️', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_types',      label:'Fee Types',                 icon:'🏷️', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_discounts',  label:'Discounts',                 icon:'🎟️', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_extra',      label:'Extra Fees',                icon:'➕', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_late',       label:'Late Fees & Receipt Numbering', icon:'⏰', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_defaulters', label:'Fee Defaulters',            icon:'⚠️', category:'Finance', parent:'managefee', isNew:true },
    { key:'managefee_kpi_collected', label:'Fee totals: Collected amount (hide to keep it private)', icon:'🙈', category:'Finance', parent:'managefee', isNew:true, viewOnly:true },
    { key:'managefee_kpi_outstanding', label:'Fee totals: Outstanding amount', icon:'🙈', category:'Finance', parent:'managefee', isNew:true, viewOnly:true },
    { key:'managefee_kpi_billed', label:'Fee totals: Billed (net of discounts)', icon:'🙈', category:'Finance', parent:'managefee', isNew:true, viewOnly:true },
    { key:'managefee_kpi_overdue', label:'Fee totals: Students overdue', icon:'🙈', category:'Finance', parent:'managefee', isNew:true, viewOnly:true },
    { key:'accounting',  label:'Accounting',         icon:'💼', category:'Finance' },
    { key:'accounting_overview', label:'Overview',   icon:'📊', category:'Finance', parent:'accounting' },
    { key:'accounting_expected', label:'Expected money card (fees and advances still to come in)', icon:'🧾', category:'Finance', parent:'accounting', isNew:true, viewOnly:true },
    { key:'accounting_income', label:'Income',       icon:'💰', category:'Finance', parent:'accounting' },
    { key:'accounting_expenses', label:'Expenses',   icon:'💸', category:'Finance', parent:'accounting' },
    { key:'accounting_segments', label:'P&L by Account', icon:'📈', category:'Finance', parent:'accounting', isNew:true },
    { key:'accounting_categories', label:'Categories', icon:'🏷️', category:'Finance', parent:'accounting' },
    { key:'accounting_chartofaccounts', label:'Chart of Accounts', icon:'🗂️', category:'Finance', parent:'accounting', isNew:true },
    { key:'accounting_journal', label:'Journal Vouchers', icon:'📒', category:'Finance', parent:'accounting', isNew:true },
    { key:'accounting_bank', label:'Bank & Reconciliation', icon:'🏦', category:'Finance', parent:'accounting', isNew:true },
    { key:'accounting_assets', label:'Fixed Assets', icon:'🏢', category:'Finance', parent:'accounting', isNew:true },
    { key:'accounting_budget', label:'Budgets', icon:'📅', category:'Finance', parent:'accounting', isNew:true },

    { key:'staff',       label:'Staff Directory',    icon:'🧑‍💼', category:'Staff' },
    { key:'staff_depts', label:'Departments & Designations', icon:'🏢', category:'Staff', isNew:true },
    { key:'staff_idcards', label:'ID Cards',         icon:'🪪', category:'Staff', isNew:true },
    { key:'staff_payroll', label:'Payroll',          icon:'💵', category:'Staff', isNew:true },
    { key:'staff_attendance', label:'Staff Attendance', icon:'🕒', category:'Staff' },
    { key:'staff_attendance_biometric', label:'Biometric Sync (add-on). View = see punches and the Punches column · Create = add a missed punch by hand · Edit = match staff, timings, tracking, hide entries · Delete = remove a hand-added punch', icon:'🖐️', category:'Staff', parent:'staff_attendance', isNew:true },
    { key:'staff_activity', label:'Staff Activity (monitoring dashboard; Admin and Principal by default)', icon:'📊', category:'Staff', isNew:true },
    { key:'staff_reports',    label:'Staff Reports',    icon:'📈', category:'Staff' },
    { key:'adm_retention', label:'Admissions & Retention (enquiry tracker, reasons for leaving, referrals, strength, parent survey)', icon:'🎯', category:'Academics', isNew:true },
    { key:'learn_support', label:'Learning Support (add-on: watch list, skill levels, plans, groups, follow-up; approve = close a plan, approve test questions, cancel a test)', icon:'🌱', category:'Academics', isNew:true },
    { key:'question_review', label:'Question Review (one-time teacher check of draft test questions). View = review the questions assigned to you · Create = suggest a new question · Edit = assign teachers, apply or keep opinions · Approve = approve reviewed questions (never a Teacher). The Admin switches it ON in Learning Support → Settings', icon:'✅', category:'Academics', parent:'learn_support', isNew:true },
    { key:'spoken_english', label:'Spoken English (add-on; who can do what inside it: Spoken English → Settings)', icon:'🗣️', category:'Academics', isNew:true },
    { key:'staff_appraisal',  label:'Teacher Profiles & Growth (class visits, feedback, training, plans)', icon:'🌱', category:'Staff', isNew:true },
    { key:'staff_appraisal_all', label:'Teacher Profiles: see every teacher (others see only their own)', icon:'👥', category:'Staff', parent:'staff_appraisal', isNew:true },

    { key:'inventory',   label:'Inventory',          icon:'📦', category:'Facilities' },
    { key:'inventory_items',    label:'Products / Items',   icon:'🏷️', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_sell',     label:'Sell (POS)',         icon:'🛒', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_approvals', label:'Approvals',         icon:'✅', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_saleshistory', label:'Sales History',  icon:'🧾', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_stockoverview', label:'Stock Overview', icon:'📊', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_dayclose', label:'Day Close & Balance Collection (collect balance, close the day, print bills)', icon:'💰', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_yearend', label:'Year-end Stock Count (view; only the Admin can count and close the year)', icon:'📅', category:'Facilities', parent:'inventory', isNew:true },
    { key:'inventory_teachercopies', label:'Teacher Copies (request / return; approval is Admin only)', icon:'📚', category:'Facilities', parent:'inventory', isNew:true },
    { key:'transport',   label:'Transport',          icon:'🚌', category:'Facilities' },
    { key:'transport_routes', label:'Routes',            icon:'🚌', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_trips', label:'Trips & Riders (view; create / edit / delete = manage the bus trips and their stop order)', icon:'🧭', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_runs', label:'Today\'s Trips (start, finish or cancel a trip; create = allowed)', icon:'🚦', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_triprider', label:'Trip Riders (put students on a trip, remove them)', icon:'🧍', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_assign', label:'Assign Students',   icon:'🧾', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_roster', label:'Route Roster',      icon:'📋', category:'Facilities', parent:'transport', isNew:true },
    { key:'transport_buspass', label:'Bus Passes',       icon:'🪪', category:'Facilities', parent:'transport', isNew:true },
    { key:'library',     label:'Library',            icon:'📚', category:'Facilities' },
    { key:'library_catalog',     label:'Catalog',           icon:'📚', category:'Facilities', parent:'library', isNew:true },
    { key:'library_issuereturn', label:'Issue & Return',    icon:'🔄', category:'Facilities', parent:'library', isNew:true },
    { key:'library_overdue',     label:'Overdue & Fines',   icon:'⚠️', category:'Facilities', parent:'library', isNew:true },
    { key:'library_settings',    label:'Settings',          icon:'⚙️', category:'Facilities', parent:'library', isNew:true },
    { key:'hostel',      label:'Hostel',             icon:'🏠', category:'Facilities' },
    { key:'hostel_rooms', label:'Rooms',              icon:'🛏️', category:'Facilities', parent:'hostel', isNew:true },
    { key:'hostel_allot', label:'Allot Students',     icon:'🧾', category:'Facilities', parent:'hostel', isNew:true },
    { key:'hostel_roster', label:'Room Roster',       icon:'📋', category:'Facilities', parent:'hostel', isNew:true },
    { key:'scouts',      label:'Scouts & Guides',    icon:'⚜️', category:'Facilities', isNew:true },

    { key:'reports',     label:'Reports (menu access)', icon:'📈', category:'Reports' },
    { key:'reports_academic',   label:'Academic Reports',   icon:'🎓', category:'Reports' },
    { key:'reports_attendance', label:'Attendance Reports', icon:'📋', category:'Reports' },
    { key:'reports_marks',      label:'Marks Reports',      icon:'📝', category:'Reports' },
    { key:'reports_accounts',   label:'Accounts Reports',   icon:'💰', category:'Reports' },
    { key:'reports_employee',   label:'Employee Reports',   icon:'🧑‍💼', category:'Reports' },
    { key:'reports_teacher_performance', label:'Teacher Performance Reports', icon:'🧑‍🏫', category:'Reports' },
    { key:'reports_inventory',  label:'Inventory / Stock Reports', icon:'📦', category:'Reports', isNew:true },
    { key:'reports_transport',  label:'Transport / Vehicle Reports', icon:'🚌', category:'Reports', isNew:true },
    { key:'reports_library',    label:'Library Reports', icon:'📚', category:'Reports', isNew:true },
    { key:'reports_hostel',     label:'Hostel Reports', icon:'🏠', category:'Reports', isNew:true },
    { key:'reports_admissions', label:'Admissions / Inquiry Reports', icon:'📝', category:'Reports', isNew:true },
    { key:'reports_custom',     label:'Custom Report Builder', icon:'🛠️', category:'Reports' },

    { key:'setup',       label:'Initial Setup (legacy)', icon:'⚙️', category:'Configuration', hidden:true },
    { key:'setup_schoolprofile', label:'School Profile',  icon:'🏫', category:'Configuration', isNew:true },
    { key:'setup_classes',       label:'Classes',         icon:'📚', category:'Configuration', isNew:true },
    { key:'setup_academicyear',  label:'Academic Year',   icon:'📅', category:'Configuration', isNew:true },
    { key:'setup_feestructure',  label:'Fee Structure',   icon:'💳', category:'Configuration', isNew:true },
    { key:'setup_promotions',    label:'Promotions Setup', icon:'⬆️', category:'Configuration', isNew:true },
    { key:'setup_refundpolicy',  label:'Refund Policy (Admin only — hidden from every other role)', icon:'💸', category:'Configuration', isNew:true },
  ];

  const PERMISSION_ACTIONS = ['view','create','edit','delete','print','approve'];
  const PERMISSION_CATEGORY_COLORS = { Overview:'#544C6B', Academics:'#2a4d8f', Communication:'#a02463', Website:'#1f7ea1', Finance:'#1f7a4d', Staff:'#b8621b', Facilities:'#6b4fa0', Reports:'#188F86', Configuration:'#CB9A2E' };
  // Built once from each module's own `parent` field, so every place that
  // needs "what are this module's children" (the bug fix below, and the
  // editor UI) reads off one source of truth instead of the many separate
  // hand-maintained *_SUBMODULE_KEYS lists further down (those still exist
  // for their own named helpers, but this is the generic version).
  const CHILDREN_OF_PARENT = {};
  PERMISSION_MODULES.forEach(m => { if(m.parent) (CHILDREN_OF_PARENT[m.parent] = CHILDREN_OF_PARENT[m.parent] || []).push(m.key); });
  // A parent module's own "View" checkbox used to be the ONLY thing that
  // decided whether its sidebar entry appeared at all — so granting a
  // custom role "Fee Collection & Receipts" (a child of Manage Fee) did
  // nothing until an admin ALSO remembered to separately tick "View" on the
  // unrelated-looking "Manage Fee" parent row. That's the bug reported:
  // "unless I allow full permission for the module it's not being viewed."
  // Fix: a parent is implicitly viewable the moment ANY of its children has
  // ANY permission at all — granting the child is now sufficient by itself.
  function moduleHasAnyChildPermission(ov, parentKey){
    const children = CHILDREN_OF_PARENT[parentKey];
    if(!children || !children.length) return false;
    return children.some(ck => {
      const cp = ov.permissions[ck];
      return cp && PERMISSION_ACTIONS.some(a => cp[a]);
    });
  }
  // Same bug, one level up: a FLAT module with no children (Manage Student,
  // Manage Fee's own row, Inventory's own row, Manage Staff, ...) used to
  // stay completely invisible unless its own "View" box specifically was
  // ticked — so an admin who granted Office Assistant only "Create" (or only
  // "Approve") on a module, meaning to let them do that one thing, found the
  // whole module missing from the sidebar with no obvious reason why.
  // Fix: a module is implicitly viewable the moment ANY of its own action
  // checkboxes is ticked, not just "View" specifically — the module then
  // shows up in the sidebar, and each individual button/screen inside it
  // still only shows for the specific action that's actually granted (every
  // button already gates itself with its own canDo(module, action) check;
  // this only ever widens whether the module's page is reachable at all,
  // never which buttons appear once you're on it).
  function moduleHasAnyOwnPermission(ov, moduleKey){
    const p = ov.permissions[moduleKey];
    return !!(p && PERMISSION_ACTIONS.some(a => p[a]));
  }
  // Pages that manage who can log in and what every role can do are never
  // delegable through this matrix, no matter how a role is customized —
  // otherwise a role could grant itself (or anyone) more access than it
  // already has. They're shown in the matrix UI as a locked, informational
  // list rather than as checkboxes; actual visibility stays hardcoded to
  // role === 'Admin' in applyRolePermissions(), same as before this feature.
  const LOCKED_ADMIN_ONLY_PAGES = [
    { label:'Users & Roles', icon:'👤' },
    { label:'Roles & Permissions', icon:'🔐' },
    { label:'Student / Parent Logins', icon:'🔑' },
    { label:'Admin Tools', icon:'🛠️' },
  ];

  let customRoles = [];
  function emptyPermSet(){
    const p = {};
    PERMISSION_MODULES.forEach(m => { p[m.key] = {}; PERMISSION_ACTIONS.forEach(a => { p[m.key][a] = false; }); });
    return p;
  }
  async function loadCustomRoles(){
    customRoles = await storageGet(CUSTOM_ROLES_KEY, []);
  }
  function findRoleOverride(role){
    // Student and Parent logins are deliberately locked to their own child's
    // data (the My Portal page), which the generic module-permission system
    // has no concept of — "view" on Manage Fee or Exams there means "see the
    // whole school's", not "see my own child's". So these two roles never
    // participate in custom permission overrides, no matter what a saved
    // override in the database says (this is what closes the gap where a
    // custom "Parent"/"Student" role — created via Roles & Permissions'
    // built-in "Edit Permissions" — used to leak every student's fee/marks
    // data to every parent).
    if(role === 'Student' || role === 'Parent') return undefined;
    return customRoles.find(r => r.name === role);
  }
  function getRoleViews(role){
    const ov = findRoleOverride(role);
    if(ov){
      return PERMISSION_MODULES.filter(m => {
        if(ov.permissions[m.key] !== undefined) return moduleHasAnyOwnPermission(ov, m.key) || moduleHasAnyChildPermission(ov, m.key);
        // This module didn't exist yet when the override was saved — fall back to the role's built-in default instead of silently hiding it.
        return ROLE_VIEWS[role] ? ROLE_VIEWS[role].includes(m.key) : false;
      }).map(m => m.key);
    }
    return ROLE_VIEWS[role] || [];
  }
  function getRolePermission(role, moduleKey, action){
    const ov = findRoleOverride(role);
    if(ov){
      if(ov.permissions[moduleKey] !== undefined){
        if(action === 'view') return moduleHasAnyOwnPermission(ov, moduleKey) || moduleHasAnyChildPermission(ov, moduleKey);
        return !!ov.permissions[moduleKey][action];
      }
      return ROLE_VIEWS[role] ? ROLE_VIEWS[role].includes(moduleKey) : false;
    }
    return ROLE_VIEWS[role] ? ROLE_VIEWS[role].includes(moduleKey) : false; // built-in default: full access to any view they can see
  }
  // Shorthand for gating a button/action for the CURRENTLY logged-in user
  // against a simple (non-sub-scoped) module — e.g. canDo('admissions','create').
  // Sub-scoped modules keep using their own dedicated helper (getAccountingTabAccess,
  // getResultTabAccess, getStaffSubpageAccess, getSetupTabAccess, getReportCategoryAccess)
  // since each of those has its own fallback-to-parent behavior.
  function canDo(moduleKey, action){
    if(!currentUser) return false;
    return getRolePermission(currentUser.role, moduleKey, action);
  }
  // A Teacher login's real duties — enforced server-side too (see
  // getTeacherScope in server.js) — are their homeroom class
  // (classTeacherClass/classTeacherSection on their own staff record) and
  // the subject+section combinations they're the assigned Subject Teacher
  // for (subjectStaffForSection, the same lookup the Subjects screen
  // itself uses). Mirrored here so Attendance and Marks Entry only ever
  // show a Teacher their own classes/subjects to begin with, instead of
  // showing every class and then failing silently to save.
  function myTeacherScope(){
    if(!currentUser || currentUser.role !== 'Teacher') return null;
    const myStaff = staffList.find(st => st.linkedUserId === currentUser.id);
    // `unlinked: true` means this login has no staff record pointing back at
    // it at all (staff.linkedUserId never got set/persisted) — distinct from
    // a real staff record that simply has no class/subject assigned yet, so
    // Attendance/Marks Entry can tell a teacher the actual problem instead of
    // implying their timetable assignment is missing when it's really just
    // their login that needs linking (see openLoginForStaff/saveUser and the
    // Staff-edit Contact tab's "create a login" flow).
    if(!myStaff) return { staffId: null, classTeacherOf: null, subjectSections: [], unlinked: true };
    const classTeacherOf = (myStaff.classTeacherClass && myStaff.classTeacherSection)
      ? { className: myStaff.classTeacherClass, section: myStaff.classTeacherSection } : null;
    const subjectSections = [];
    subjectsList.forEach(subj => {
      (subj.sections||[]).forEach(sec => {
        if(subjectStaffForSection(subj, sec).includes(myStaff.id)){
          subjectSections.push({ subject: subj.name, className: subj.className, section: sec });
        }
      });
    });
    return { staffId: myStaff.id, classTeacherOf, subjectSections };
  }
  function getReportCategoryAccess(role, moduleKey){
    const ov = findRoleOverride(role);
    if(ov && ov.permissions[moduleKey] !== undefined) return !!ov.permissions[moduleKey].view;
    // No explicit choice made yet for this report category — default to visible if the role has Reports access at all.
    return getRoleViews(role).includes('reports');
  }
  // Staff Attendance and Staff Reports moved from the Manage Attendance and Reports modules into
  // the Staff module. An admin can now grant/restrict each independently via Roles & Permissions.
  // Until they do, access defaults to whatever the role already had for the equivalent legacy
  // permission (or full Staff access), so no one silently loses what they could already do.
  function getStaffAttendanceAccess(role, action){
    action = action || 'view';
    const ov = findRoleOverride(role);
    if(ov && ov.permissions['staff_attendance'] !== undefined) return !!ov.permissions['staff_attendance'][action];
    return getRolePermission(role, 'staff', action) || getRolePermission(role, 'attendance', action);
  }
  // Biometric Sync (add-on) has its own row. No choice saved for it yet -> it follows Staff Attendance, so nobody silently loses access.
  function getBiometricAccess(role, action){
    action = action || 'view';
    const ov = findRoleOverride(role);
    if(ov && ov.permissions['staff_attendance_biometric'] !== undefined) return !!ov.permissions['staff_attendance_biometric'][action];
    return getStaffAttendanceAccess(role, action);
  }
  function canBiometric(action){ return !!currentUser && getBiometricAccess(currentUser.role, action); }
  const ATTENDANCE_TAB_KEYS = { reports:'attendance_reports', holidays:'attendance_holidays', settings:'attendance_settings', low:'attendance_low', corrections:'attendance_corrections' };
  function canAttendanceTab(tab){ return tab === 'mark' || canSub(ATTENDANCE_TAB_KEYS[tab], 'attendance', 'view'); }
  function getStaffReportsAccess(role, action){
    action = action || 'view';
    const ov = findRoleOverride(role);
    if(ov && ov.permissions['staff_reports'] !== undefined) return !!ov.permissions['staff_reports'][action];
    return getRolePermission(role, 'staff', action) || getReportCategoryAccess(role, 'reports_employee') || getReportCategoryAccess(role, 'reports_teacher_performance');
  }
  // Staff Activity is a school-wide monitoring dashboard (homework assigned,
  // submissions reviewed, parent concerns responded to, attendance marked,
  // staff present/absent today) — it shows every staff member's own numbers
  // to whoever opens it, so unlike the other Staff sub-pages it defaults to
  // Admin/Principal only rather than inheriting plain Staff-module access.
  // An admin can still open it up to another role explicitly via Roles &
  // Permissions, same override mechanism as every other sub-module here.
  function getStaffActivityAccess(role){
    const ov = findRoleOverride(role);
    if(ov && ov.permissions['staff_activity'] !== undefined) return !!ov.permissions['staff_activity'].view;
    return role === 'Admin' || role === 'Principal';
  }
  // Generic fallback-aware sub-module access check: every "module has several
  // distinct tabs/buttons, each independently permissionable" case in the app
  // goes through this one function. No explicit choice saved yet for the
  // sub-module itself → fall back to the parent module's own permission, so
  // nothing that used to work silently breaks the moment a sub-module is
  // introduced — an admin only sees a behavior change once they deliberately
  // narrow a specific sub-module down in Roles & Permissions.
  // School-wide rules that only the Admin / Principal should change unless the Admin deliberately gives them to another role
  // (Roles & Permissions). With no choice saved, these do NOT follow the parent module, so a teacher who may mark attendance
  // does not also get to change the attendance rules.
  const MANAGER_ONLY_SUBS = ['attendance_settings'];
  function getSubModuleAccess(role, subKey, parentKey, action){
    action = action || 'view';
    const ov = findRoleOverride(role);
    if(ov && ov.permissions[subKey] !== undefined) return !!ov.permissions[subKey][action];
    if(MANAGER_ONLY_SUBS.indexOf(subKey) >= 0) return role === 'Admin' || role === 'Principal';
    return getRolePermission(role, parentKey, action);
  }
  // Thin, named wrappers kept for every existing call site + readability —
  // all delegate to getSubModuleAccess above.
  function getAccountingTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'accounting', action); }
  const RESULT_SUBMODULE_KEYS = ['result_admitcards','result_roomallotment','result_progress','result_consolidated','result_yearend','result_examtemplates','result_grading','result_templates'];
  function getResultTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'result', action); }
  const STAFF_SUBPAGE_KEYS = ['staff_depts','staff_idcards','staff_payroll'];
  function getStaffSubpageAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'staff', action); }
  const SETUP_SUBMODULE_KEYS = ['setup_schoolprofile','setup_classes','setup_academicyear','setup_feestructure','setup_promotions','setup_refundpolicy'];
  function getSetupTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'setup', action); }
  // Newly added sub-module groups (each mirrors that module's own tabs/buttons
  // one-for-one) — same fallback-to-parent behavior throughout.
  const EXAMS_SUBMODULE_KEYS = ['exams_definitions','exams_marks','exams_entrystatus','exams_results','exams_schedule','exams_holidays'];
  function getExamsTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'exams', action); }
  const TIMETABLE_SUBMODULE_KEYS = ['timetable_class','timetable_teacher','timetable_periods'];
  function getTimetableTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'timetable', action); }
  const SYLLABUS_SUBMODULE_KEYS = ['syllabus_tracker','syllabus_homework'];
  function getSyllabusTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'syllabus', action); }
  const PROMOTRANSFER_SUBMODULE_KEYS = ['promo_promote','promo_section','promo_transfer','promo_approvals'];
  function getPromoTransferTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'promotransfer', action); }
  const PARENTDESK_SUBMODULE_KEYS = ['parentdesk_fees','parentdesk_academics','parentdesk_messages','parentdesk_log','parentdesk_remind','parentdesk_inputs'];
  function getParentDeskAccess(role, sub, action){ return getSubModuleAccess(role, 'parentdesk_' + sub, 'parentdesk', action); }
  const COMMS_SUBMODULE_KEYS = ['comms_compose','comms_log'];
  function getCommsTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'announcements', action); }
  const NOTICEBOARD_SUBMODULE_KEYS = ['noticeboard_post','noticeboard_headings','noticeboard_website'];
  function getNoticeBoardTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'noticeboard', action); }
  // Dashboard sections: each one is its own View-only row in Roles & Permissions, so an
  // admin can choose exactly which parts of the Dashboard each role sees. A role with no
  // saved choice for a section follows its Dashboard permission (nothing changes for
  // existing roles until an admin edits them).
  const DASHBOARD_SUBMODULE_KEYS = ['dashboard_today','dashboard_office_today','dashboard_headcount','dashboard_quickaccess','dashboard_fee_totals','dashboard_fee_overview','dashboard_fee_category','dashboard_students','dashboard_fee_trend','dashboard_attendance_trend','dashboard_payments'];
  function canDashboardSection(key){ return canSub(key, 'dashboard', 'view'); }
  const MANAGEFEE_SUBMODULE_KEYS = ['managefee_collection','managefee_refunds','managefee_joining','managefee_reports','managefee_structure','managefee_types','managefee_discounts','managefee_extra','managefee_late','managefee_defaulters','managefee_kpi_collected','managefee_kpi_outstanding','managefee_kpi_billed','managefee_kpi_overdue'];
  function getManageFeeTabAccess(role, moduleKey, action){
    if(moduleKey === 'managefee_refunds') return refundPermFor(role, action || 'view');
    return getSubModuleAccess(role, moduleKey, 'managefee', action);
  }
  const INVENTORY_SUBMODULE_KEYS = ['inventory_items','inventory_sell','inventory_approvals','inventory_saleshistory','inventory_stockoverview','inventory_teachercopies','inventory_dayclose','inventory_yearend'];
  function getInventoryTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'inventory', action); }
  const TRANSPORT_SUBMODULE_KEYS = ['transport_routes','transport_trips','transport_runs','transport_triprider','transport_assign','transport_roster','transport_buspass'];
  function getTransportTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'transport', action); }
  const LIBRARY_SUBMODULE_KEYS = ['library_catalog','library_issuereturn','library_overdue','library_settings'];
  function getLibraryTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'library', action); }
  const HOSTEL_SUBMODULE_KEYS = ['hostel_rooms','hostel_allot','hostel_roster'];
  function getHostelTabAccess(role, moduleKey, action){ return getSubModuleAccess(role, moduleKey, 'hostel', action); }
  // Current-user shorthand for the generic checker, for terser call sites.
  function canSub(subKey, parentKey, action){
    if(!currentUser) return false;
    return getSubModuleAccess(currentUser.role, subKey, parentKey, action);
  }
  // Fee totals (Collected / Outstanding / Billed / Students overdue) can each be hidden per role in Roles & Permissions > Manage Fee.
  // No choice saved = shown, exactly as before. Used by every screen that shows a school-wide fee total.
  function feeTotalOk(k){
    try{ return !currentUser || getSubModuleAccess(currentUser.role, 'managefee_kpi_' + k, 'managefee', 'view'); }catch(e){ return true; }
  }
  // Fee reports and which totals each one shows. A report is hidden for a role that may not see one of them.
  const FEE_REPORT_NEEDS = {
    revenue_by_date:['collected'], feetype_totals:['collected','billed'], fee_collection:['collected'],
    fee_outstanding:['outstanding'], fee_defaulters_by_type:['outstanding'], nil_paid:['outstanding'],
    fee_due_payable_classwise:['collected','outstanding','billed'], concession_report:['billed'],
    tr_fee_collection:['collected'], hostel_fee_collection:['collected']
  };
  function feeReportAllowed(id){ return !(FEE_REPORT_NEEDS[id] || []).some(k => !feeTotalOk(k)); }
  // Putting a notice on the PUBLIC school website is a separate, stricter
  // permission than posting inside the ERP: unless an admin has explicitly
  // granted "Publish to Public Website" to a role in Roles & Permissions,
  // only Admin and Principal can do it. (The server enforces the same rule.)
  function canPublishToWebsite(){
    if(!currentUser) return false;
    const role = currentUser.role;
    if(role === 'Admin') return true;
    const ov = findRoleOverride(role);
    if(ov && ov.permissions && ov.permissions.noticeboard_website !== undefined) return !!ov.permissions.noticeboard_website.create;
    return role === 'Principal';
  }
  function allRoleNames(){
    return [...ROLES, ...customRoles.map(r => r.name).filter(n => !ROLES.includes(n))];
  }
  function seedPermissionsFromDefault(roleName){
    const p = emptyPermSet();
    const defaultViews = ROLE_VIEWS[roleName] || [];
    defaultViews.forEach(key => {
      if(p[key]) PERMISSION_ACTIONS.forEach(a => { p[key][a] = true; });
    });
    // A handful of modules' sub-pages aren't separate sidebar views, so
    // they're not in ROLE_VIEWS — but any role that already gets the parent
    // module by default should still see all its sub-pages by default too,
    // exactly as before those sub-permissions existed. An admin can then
    // selectively narrow individual sub-pages down afterward.
    const SUBMODULE_GROUPS_BY_PARENT = {
      accounting: ['accounting_overview','accounting_expected','accounting_income','accounting_expenses','accounting_segments','accounting_categories','accounting_chartofaccounts','accounting_journal','accounting_bank','accounting_assets','accounting_budget'],
      result: RESULT_SUBMODULE_KEYS,
      setup: SETUP_SUBMODULE_KEYS,
      staff: STAFF_SUBPAGE_KEYS,
      exams: EXAMS_SUBMODULE_KEYS,
      timetable: TIMETABLE_SUBMODULE_KEYS,
      syllabus: SYLLABUS_SUBMODULE_KEYS,
      promotransfer: PROMOTRANSFER_SUBMODULE_KEYS,
      announcements: COMMS_SUBMODULE_KEYS,
      parentdesk: PARENTDESK_SUBMODULE_KEYS,
      inbox: ['inbox_leave','inbox_certificates','inbox_ptm','inbox_library'],
      noticeboard: NOTICEBOARD_SUBMODULE_KEYS,
      dashboard: DASHBOARD_SUBMODULE_KEYS,
      managefee: MANAGEFEE_SUBMODULE_KEYS,
      inventory: INVENTORY_SUBMODULE_KEYS,
      transport: TRANSPORT_SUBMODULE_KEYS,
      library: LIBRARY_SUBMODULE_KEYS,
      hostel: HOSTEL_SUBMODULE_KEYS,
    };
    Object.keys(SUBMODULE_GROUPS_BY_PARENT).forEach(parentKey => {
      if(defaultViews.includes(parentKey)){
        SUBMODULE_GROUPS_BY_PARENT[parentKey].forEach(key => {
          if(p[key]) PERMISSION_ACTIONS.forEach(a => { p[key][a] = true; });
        });
      }
    });
    // Approving fee refunds is never granted by default except to Admin / Principal (the Principal is held to the refund policy's limit).
    if(roleName !== 'Admin' && roleName !== 'Principal' && p.managefee_refunds){
      p.managefee_refunds.approve = false;
    }
    // Changing how a mid-year joiner is billed is never granted by default except to Admin (it can be given in Roles & Permissions).
    if(roleName !== 'Admin' && p.managefee_joining){ PERMISSION_ACTIONS.forEach(a => { if(a !== 'view') p.managefee_joining[a] = false; }); }
    if(roleName !== 'Admin' && roleName !== 'Principal' && p.managefee_reports){
      p.managefee_reports.approve = false;
    }
    // Approving expenses / confirming bank deposits (Cash Controls) is never granted by default except to Admin / Principal.
    if(roleName !== 'Admin' && roleName !== 'Principal'){ ['accounting_expenses','accounting_bank'].forEach(k => { if(p[k]) p[k].approve = false; }); }
    // Publishing to the public website is never granted by default except to Admin / Principal.
    if(roleName !== 'Admin' && roleName !== 'Principal' && p.noticeboard_website){
      PERMISSION_ACTIONS.forEach(a => { p.noticeboard_website[a] = false; });
    }
    return p;
  }

  let users = [];
  let currentUser = null;
  // Set from the login/`/api/me` response's `moduleAccess` field (see
  // server.js) — mirrors the shape vendor-reporting.js's getModuleAccess()
  // returns. Billing-driven, separate from the role-based ROLE_VIEWS system:
  // `restricted: false` (the default) means every module is available,
  // exactly as before this existed.
  let moduleAccess = { restricted: false, enabledKeys: [] };
  /* Optional add-ons (Scouts & Guides) are not part of any plan's modules: a school has one only when the SVM EdTech Admin ticked it.
     Until the school's plan is known the server says "not confirmed" and everything stays open, like before add-ons existed. */
  function isAddonOn(key){
    const a = moduleAccess && moduleAccess.addons;
    return !a || !a.confirmed || (Array.isArray(a.list) && a.list.indexOf(key) >= 0);
  }
  function isModuleEnabledByPlan(key){
    return !moduleAccess.restricted || moduleAccess.enabledKeys.includes(key);
  }

  // Headers the server's audit log reads to know who made a change — see
  // server.js's central logging hook on the /api/:resource dispatcher.
  // encodeURIComponent guards against names with non-ASCII characters
  // (accented letters, non-Latin scripts), since raw UTF-8 in a header
  // value can throw inside the browser's Headers implementation; the
  // server decodes it back with decodeHeaderValue(). No entry is added
  // when nobody is signed in (e.g. the one anonymous write this app
  // accepts, the public admission-inquiry form) — the server just logs the
  // actor as unknown in that case, which is the accurate answer.
  function actorHeaders(){
    if(!currentUser) return {};
    return {
      'X-Actor-Name': encodeURIComponent(currentUser.name || currentUser.username || ''),
      'X-Actor-Role': encodeURIComponent(currentUser.role || ''),
    };
  }

  async function loadUsers(){
    // The default admin account is seeded server-side on first run (server.js),
    // with a random password printed once to the server console — this used to
    // create a hardcoded admin/admin123 account from here instead, which meant
    // that exact password sat in plain text in the shipped JavaScript regardless
    // of whether anyone had actually changed it since. Nothing here fabricates
    // a login anymore; this only loads whatever accounts already exist.
    let stored = await storageGet(USERS_KEY, null) || [];
    users = stored;
  }

  // Purely a UX aid, not a security boundary by itself — the actual gate is
  // the server checking this against the account's real role (see
  // submitLogin below and the matching check in /api/login). Lets someone
  // who fat-fingers the wrong tab find out immediately ("this is a Staff
  // account") instead of just being told the password's wrong.
  let loginAudience = 'staff';
  function setLoginAudience(audience){
    loginAudience = audience;
    document.getElementById('loginAudienceStaffBtn').classList.toggle('active', audience === 'staff');
    document.getElementById('loginAudienceStaffBtn').setAttribute('aria-selected', audience === 'staff');
    document.getElementById('loginAudienceParentBtn').classList.toggle('active', audience === 'parent');
    document.getElementById('loginAudienceParentBtn').setAttribute('aria-selected', audience === 'parent');
    document.getElementById('loginError').style.display = 'none';
  }

  function toggleForgotPassword(show){
    document.getElementById('loginForm').style.display = show ? 'none' : 'block';
    document.getElementById('forgotForm').style.display = show ? 'block' : 'none';
    document.getElementById('forgotError').style.display = 'none';
    document.getElementById('forgotSuccess').style.display = 'none';
  }

  async function resetPasswordWithCode(e){
    e.preventDefault();
    const uname = document.getElementById('fpUsername').value.trim();
    const errEl = document.getElementById('forgotError');
    const okEl = document.getElementById('forgotSuccess');
    errEl.style.display = 'none';
    okEl.style.display = 'none';
    if(!uname){ errEl.textContent = 'Enter your username.'; errEl.style.display = 'block'; return false; }
    try{
      const res = await fetch('/api/password-reset-request', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username: uname }) });
      const d = await res.json().catch(() => ({}));
      if(!res.ok){ errEl.textContent = d.error || 'Could not send the request.'; errEl.style.display = 'block'; return false; }
      okEl.textContent = d.message || 'Request sent to the school office.';
      okEl.style.display = 'block';
    }catch(err){ errEl.textContent = 'Could not reach the server. Try again.'; errEl.style.display = 'block'; }
    return false;
  }

  // Whether someone is signed in is now decided by the server, not by
  // whatever sessionStorage happens to say — anyone could set
  // rgv_current_user in devtools before, and the app would just believe it.
  // /api/me answers based on the httpOnly session cookie the server issued
  // at login, which client-side code never sees or controls. This call
  // happens once, right after the app's very first (necessarily
  // unauthenticated, since there's no cookie yet on a first visit) pass
  // through loadAllAppData() below — so on a fresh visit this correctly
  // finds no session and shows the login screen, and on a page refresh
  // while already signed in, it finds the real session and re-runs
  // loadAllAppData() a second time so every module has the actual data
  // (the first pass, before we knew the session was valid, mostly got 401s
  // and fell back to whatever was cached locally).
  // ---------- Web Push subscription (Parent/Student + Admin/Principal logins) ----------
  // Fee payment, fee due, marks-published and Absent/Late/Leave attendance
  // pushes all come from server.js's notify* functions (see "Notifications:
  // Web Push + WhatsApp") — this just gets the browser subscribed so
  // there's somewhere to send them. Called after every successful sign-in
  // (see initAuth/submitLogin), fire-and-forget — it quietly no-ops
  // wherever it can't work (older browser, permission denied, or this
  // school's deploy hasn't set VAPID keys yet) rather than ever blocking
  // login itself.
  // Admin/Principal were added alongside the Approvals Center (see
  // "Approvals Center" further below) — a deletion request or fee-discount
  // request now pushes to them the same way a fee payment pushes to a
  // parent, so "someone needs my approval" reaches them even with the app
  // closed, not just while they happen to have it open for the in-app bell
  // to poll.
  function urlBase64ToUint8Array(base64String){
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
  }
  async function maybeSubscribeToPush(){
    if(!currentUser) return;   // every login (teachers and other staff included) can subscribe
    if(!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    try{
      const keyRes = await fetch('/api/push/vapid-key');
      if(!keyRes.ok) return; // this school hasn't set up push yet
      const { publicKey } = await keyRes.json();
      if(!publicKey) return;
      if(Notification.permission === 'denied') return;
      const permission = await Notification.requestPermission();
      if(permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if(!sub){
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      }
      await fetch('/api/push/subscribe', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(sub.toJSON()) });
    }catch(e){ /* never let a push-subscription hiccup interrupt login */ }
  }

  async function initAuth(){
    let u = null;
    try{
      const res = await fetch('/api/me');
      if(res.ok) u = await res.json();
    }catch(e){}
    if(u){
      const idx = users.findIndex(x => x.id === u.id);
      if(idx > -1) users[idx] = { ...users[idx], ...u }; else users.push(u);
      currentUser = u;
      moduleAccess = u.moduleAccess || { restricted: false, enabledKeys: [] };
      sessionStorage.setItem('rgv_current_user', u.id);
      if(u.mustChangePassword && !u.impersonating){ await showForcedPasswordChange(); location.reload(); return; }
      if(u.mustSetup2fa && !u.impersonating){ loginLoaderStop(); hideLoginScreen(); await showForcedTwofaSetup(); location.reload(); return; }
      loginLoaderStart('Restoring your session…', 0);
      loginLoaderStage('Loading students, fees and records…', 0, true);
      try{ await runLoadAllAppData(); } finally { loginLoaderStop(); }
      hideLoginScreen();
      applyRolePermissions();
      initSbSectionsCollapseState();
      updateMyProfileBadge();
      const allowed = getRoleViews(currentUser.role).length ? getRoleViews(currentUser.role) : ['dashboard'];
      let startView = allowed[0];
      try{ const last = JSON.parse(sessionStorage.getItem('rgv_last_view') || 'null'); if(last && last.uid === u.id && /^[a-z0-9_-]+$/i.test(last.view || '')) startView = last.view; }catch(e){}
      switchView(startView);
      // If the remembered page is gone or no longer allowed, nothing is showing: fall back to the home page.
      if(startView !== allowed[0] && !Array.from(document.querySelectorAll('[id^="view-"]')).some(el => el.style.display === 'block')) switchView(allowed[0]);
      startIdleWatcher();
      maybeSubscribeToPush();
      startApprovalsWatcher();
      if(u.impersonating) showViewingAsBar(u.impersonating.byName);
    }else{
      currentUser = null;
      sessionStorage.removeItem('rgv_current_user');
      showLoginScreen();
      // Public school name/logo for the login card (the rest of the data
      // loads after sign-in, see submitLogin()).
      try{ loadSchoolInfo().catch(()=>{}); }catch(e){}
    }
  }

  function showLoginScreen(){
    document.getElementById('loginOverlay').style.display = 'flex';
    document.getElementById('appShell').style.display = 'none';
  }
  function hideLoginScreen(){
    document.getElementById('loginOverlay').style.display = 'none';
    document.getElementById('appShell').style.display = 'flex';
  }

  // Verifies a username/password against the server (the only place that can
  // check them now — passwords are hashed and the browser never has a real
  // one to compare against locally). Returns the matching user record
  // (never including a password) on success, or null on any failure —
  // wrong credentials, unreachable server, whatever the reason.
  // Returns the verified user record on success, or null. On failure, also
  // stashes a human-readable reason on verifyLogin.lastError when the server
  // gave one (e.g. a rate-limit message) — callers that want the generic
  // "incorrect username or password" copy can just ignore it.
  async function verifyLogin(username, password, audience){
    verifyLogin.lastError = '';
    verifyLogin.wrongAudience = false;
    verifyLogin.accessSuspended = false;
    verifyLogin.networkProblem = false;
    // On a weak mobile signal a request can hang for minutes; give up after 30 s with a clear message instead.
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const killer = ctl ? setTimeout(() => ctl.abort(), 30000) : 0;
    try{
      const res = await fetch('/api/login', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ username, password, audience }), signal: ctl ? ctl.signal : undefined });
      clearTimeout(killer);
      if(!res.ok){
        if(res.status >= 500 || res.status === 502 || res.status === 503 || res.status === 504) verifyLogin.networkProblem = true;
        try{
          const body = await res.json();
          if(body && body.error) verifyLogin.lastError = body.error;
          if(body && body.wrongAudience) verifyLogin.wrongAudience = true;
          if(body && body.accessSuspended) verifyLogin.accessSuspended = true;
        }catch(e){}
        return null;
      }
      return await res.json();
    }catch(e){ clearTimeout(killer); verifyLogin.networkProblem = true; return null; }
  }
  async function submitLogin(e){
    e.preventDefault();
    const uname = document.getElementById('loginUsername').value.trim();
    const pw = document.getElementById('loginPassword').value;
    const submitBtn = e.submitter || document.querySelector('#loginForm button[type="submit"]');
    if(submitBtn) submitBtn.disabled = true; // a second tap must not send a second login
    loginLoaderStart('Verifying your credentials…', 12);
    const u = await verifyLogin(uname, pw, loginAudience);
    if(!u){
      loginLoaderStop();
      if(submitBtn) submitBtn.disabled = false;
      const errEl = document.getElementById('loginError');
      // A suspended-access or wrong-audience message is real, specific
      // guidance the person needs to see verbatim — only the plain "wrong
      // password" case gets the generic copy, so a mistyped password never
      // leaks whether suspension/audience even applies to that account.
      if(verifyLogin.networkProblem){
        errEl.textContent = 'Could not reach the school server — your signal may be weak. Your password is fine; please wait a moment and tap Sign in again.';
        errEl.style.display = 'block';
        return false;
      }
      errEl.textContent = (verifyLogin.accessSuspended || verifyLogin.wrongAudience || /too many/i.test(verifyLogin.lastError || ''))
        ? verifyLogin.lastError
        : 'Incorrect username or password.';
      errEl.style.display = 'block';
      return false;
    }
    if(u.twofaRequired){
      loginLoaderStop();
      if(submitBtn) submitBtn.disabled = false;
      document.getElementById('loginError').style.display = 'none';
      showTwofaStep(u, submitBtn);
      return false;
    }
    return await completeSignIn(u, submitBtn);
  }

  /* ---- second step of sign-in (only for accounts that turned two-step sign-in on) ---- */
  function showTwofaStep(t, submitBtn){
    const form = document.getElementById('loginForm');
    let box = document.getElementById('twofaStep');
    if(box) box.remove();
    box = document.createElement('form');
    box.id = 'twofaStep';
    const isEmail = t.method === 'email';
    box.innerHTML = `
      <p class="login-sub" style="margin:0 0 14px;">${isEmail
        ? 'We emailed a 6-digit code to <b>' + (t.emailMasked || 'your email') + '</b>. Enter it below.'
        : 'Open your authenticator app and enter the 6-digit code shown for this school.'}</p>
      <div class="f-field" style="margin-bottom:8px; text-align:left;">
        <label>Sign-in code</label>
        <input type="text" id="twofaCode" class="input" style="width:100%; letter-spacing:4px; font-size:1.2rem; text-align:center;" inputmode="numeric" autocomplete="one-time-code" maxlength="14" placeholder="123456">
      </div>
      <div id="twofaError" style="display:none; color:var(--magenta); font-size:0.82rem; margin-bottom:10px; text-align:left;"></div>
      <button type="submit" class="btn btn-primary" style="width:100%; justify-content:center; margin-top:6px;">Verify &amp; sign in</button>
      <div style="display:flex; justify-content:space-between; gap:8px; margin-top:12px; flex-wrap:wrap;">
        ${isEmail ? '<button type="button" class="settings-link" id="twofaResend">Send the code again</button>' : '<span></span>'}
        <button type="button" class="settings-link" id="twofaBack">← Back</button>
      </div>
      <p style="font-size:.78rem; opacity:.7; margin:12px 0 0; text-align:left;">Lost your phone? Type one of your saved recovery codes (like A1B2C-3D4E5) instead.</p>`;
    form.style.display = 'none';
    form.parentNode.insertBefore(box, form.nextSibling);
    const err = box.querySelector('#twofaError');
    const showErr = m => { err.textContent = m; err.style.display = 'block'; };
    const back = () => { box.remove(); form.style.display = ''; document.getElementById('loginPassword').value = ''; };
    box.querySelector('#twofaBack').onclick = back;
    if(t.twofaEmailFailed) showErr(t.error || 'Could not send the code by email.');
    const rs = box.querySelector('#twofaResend');
    if(rs) rs.onclick = async () => {
      try{
        const r = await fetch('/api/login/2fa/email', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ token: t.token }) });
        const d = await r.json().catch(() => ({}));
        if(r.ok){ err.style.display = 'none'; showToast('A new code was sent.'); } else showErr(d.error || 'Could not send the code.');
      }catch(e){ showErr('Could not reach the school server. Try again.'); }
    };
    box.onsubmit = async (ev) => {
      ev.preventDefault();
      const code = box.querySelector('#twofaCode').value.trim();
      if(!code){ showErr('Enter the code.'); return; }
      const btn = box.querySelector('button[type=submit]'); btn.disabled = true;
      loginLoaderStart('Checking your code…', 20);
      let u2 = null, d = {};
      try{
        const r = await fetch('/api/login/2fa', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ token: t.token, code }) });
        d = await r.json().catch(() => ({}));
        if(r.ok) u2 = d;
      }catch(e){ d = { error: 'Could not reach the school server — your signal may be weak. Please tap Verify again.' }; }
      if(!u2){
        loginLoaderStop(); btn.disabled = false;
        if(d.expired){ back(); const le = document.getElementById('loginError'); le.textContent = d.error || 'Please sign in again.'; le.style.display = 'block'; return; }
        showErr(d.error || 'That code is not right.'); return;
      }
      try{ await completeSignIn(u2, submitBtn); box.remove(); form.style.display = ''; }
      catch(e){ loginLoaderStop(); btn.disabled = false; showErr('Signed in, but loading failed. Please try again.'); }
    };
    setTimeout(() => { const c = box.querySelector('#twofaCode'); if(c) c.focus(); }, 50);
  }

  async function completeSignIn(u, submitBtn){
    document.getElementById('loginError').style.display = 'none';
    // Keep this app's in-memory copy of the record in sync with what the
    // server just verified, so anything elsewhere that reads from `users`
    // (e.g. the sessionStorage-based re-login on a page refresh) sees it too.
    const idx = users.findIndex(x => x.id === u.id);
    if(idx > -1) users[idx] = { ...users[idx], ...u }; else users.push(u);
    currentUser = u;
    moduleAccess = u.moduleAccess || { restricted: false, enabledKeys: [] };
    sessionStorage.setItem('rgv_current_user', u.id);
    if(u.mustChangePassword){
      loginLoaderStop();
      if(submitBtn) submitBtn.disabled = false;
      await showForcedPasswordChange();
      location.reload();
      return false;
    }
    if(u.mustSetup2fa){
      loginLoaderStop();
      if(submitBtn) submitBtn.disabled = false;
      hideLoginScreen();
      await showForcedTwofaSetup();
      location.reload();
      return false;
    }
    _sessionExpiredHandled = false;
    // The app's very first data load (at page open, before this login)
    // happened with no session cookie yet, so every module fell back to
    // whatever was cached locally instead of the real server data. Now that
    // /api/login has set a real session cookie, load everything again —
    // this time every request is authenticated and gets the actual data.
    loginLoaderStage('Loading students, fees and records…', 0, true);
    try{
      await runLoadAllAppData();
      loginLoaderStage('Almost ready…', 96);
      await loginLoaderDone();
    }finally{
      loginLoaderStop();
      if(submitBtn) submitBtn.disabled = false;
    }
    hideLoginScreen();
    applyRolePermissions();
    initSbSectionsCollapseState();
    updateMyProfileBadge();
    const allowed = getRoleViews(currentUser.role).length ? getRoleViews(currentUser.role) : ['dashboard'];
    switchView(allowed[0]);
    startIdleWatcher();
    maybeSubscribeToPush();
    startApprovalsWatcher();
    return false;
  }

  function logout(){
    stopIdleWatcher();
    stopApprovalsWatcher();
    currentUser = null;
    sessionStorage.removeItem('rgv_current_user');
    try{ sessionStorage.removeItem('rgv_last_view'); }catch(e){}
    // Best-effort — invalidates the session server-side so the cookie can't
    // be reused even if it were somehow still sitting in the browser. Not
    // awaited: there's nothing useful to do differently if this fails, and
    // the local sign-out above already happened.
    // Start the next sign-in from a clean page: otherwise marks, fees, etc. loaded for the
    // previous user (e.g. a teacher's limited list) stay in memory and the next user sees them.
    const _lo = fetch('/api/logout', { method:'POST' }).catch(()=>{});
    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';
    showLoginScreen();
    Promise.race([_lo, new Promise(r => setTimeout(r, 1500))]).then(() => { try{ location.reload(); }catch(e){} });
  }

  // ---------- Idle auto-logout ----------
  // Nobody at this school locks their workstation between periods, and this
  // ERP shows fee, payment and student-record data — leaving a signed-in
  // session open on a shared front-office computer is a real exposure, not
  // a hypothetical one. This watches for activity while someone is signed
  // in and signs them out automatically after a stretch of inactivity,
  // with a visible warning (and a countdown) before it actually happens so
  // a person who's just reading the screen isn't cut off without notice.
  // On phones/tablets (see isMobileViewport() below) this is skipped
  // entirely — those are personal devices, so only an explicit Logout
  // signs a mobile session out.
  const IDLE_LIMIT_MS = 5 * 60 * 1000;    // sign out after 5 minutes idle (desktop only)
  const IDLE_WARNING_MS = 60 * 1000;      // warn 60 seconds before that
  let idleLastActivity = Date.now();
  let idleIntervalId = null;
  let idleWarningVisible = false;

  function idleMarkActivity(){
    idleLastActivity = Date.now();
    if(idleWarningVisible) idleHideWarning();
  }

  function isMobileViewport(){
    return window.innerWidth <= 820; // same breakpoint the sidebar/off-canvas nav uses
  }

  function idleTick(){
    if(!currentUser) return; // shouldn't be running, but a safe no-op if it is
    if(isMobileViewport()){
      // Phones/tablets are personal devices, not shared front-office computers —
      // stay signed in until the person taps Logout themselves, rather than
      // getting bounced out mid-scroll on a train or between classes.
      if(idleWarningVisible) idleHideWarning();
      return;
    }
    const idleFor = Date.now() - idleLastActivity;
    if(idleFor >= IDLE_LIMIT_MS){
      idleHideWarning();
      logout();
      showToast('Signed out after a period of inactivity.');
      return;
    }
    if(idleFor >= IDLE_LIMIT_MS - IDLE_WARNING_MS){
      const secondsLeft = Math.max(0, Math.ceil((IDLE_LIMIT_MS - idleFor) / 1000));
      idleShowWarning(secondsLeft);
    }
  }

  function idleShowWarning(secondsLeft){
    idleWarningVisible = true;
    let el = document.getElementById('idleWarningOverlay');
    if(!el){
      el = document.createElement('div');
      el.id = 'idleWarningOverlay';
      el.style.cssText = 'position:fixed; top:20px; right:20px; z-index:9999; background:var(--card-bg,#fff); color:var(--text,#1a1a1a); border:1px solid var(--border,#ddd); border-radius:10px; box-shadow:0 8px 28px rgba(0,0,0,0.22); padding:16px 18px; max-width:300px; font-size:0.88rem;';
      el.innerHTML = '<div style="font-weight:600; margin-bottom:6px;">Still there?</div>'
        + '<div id="idleWarningText" style="margin-bottom:12px; opacity:0.85;"></div>'
        + '<div style="display:flex; gap:8px;">'
        + '<button type="button" class="btn btn-primary" style="flex:1; justify-content:center;" onclick="idleMarkActivity()">Stay signed in</button>'
        + '<button type="button" class="btn btn-ghost" style="flex:1; justify-content:center;" onclick="logout()">Sign out</button>'
        + '</div>';
      document.body.appendChild(el);
    }
    el.style.display = 'block';
    document.getElementById('idleWarningText').textContent =
      'You will be signed out in ' + secondsLeft + ' second' + (secondsLeft === 1 ? '' : 's') + ' due to inactivity.';
  }

  function idleHideWarning(){
    idleWarningVisible = false;
    const el = document.getElementById('idleWarningOverlay');
    if(el) el.style.display = 'none';
  }

  function startIdleWatcher(){
    if(idleIntervalId) return; // already running
    idleLastActivity = Date.now();
    ['mousemove','mousedown','keydown','scroll','touchstart','click'].forEach(evt =>
      document.addEventListener(evt, idleMarkActivity, { passive: true })
    );
    idleIntervalId = setInterval(idleTick, 1000);
  }

  function stopIdleWatcher(){
    if(!idleIntervalId) return;
    clearInterval(idleIntervalId);
    idleIntervalId = null;
    idleHideWarning();
    ['mousemove','mousedown','keydown','scroll','touchstart','click'].forEach(evt =>
      document.removeEventListener(evt, idleMarkActivity)
    );
  }

  function applyRolePermissions(){
    const allowed = getRoleViews(currentUser.role);
    document.getElementById('navDashboard').style.display = allowed.includes('dashboard') ? 'flex' : 'none';
    document.getElementById('navInsights').style.display = allowed.includes('insights') ? 'flex' : 'none';
    document.getElementById('navAdmissions').style.display = allowed.includes('admissions') ? 'flex' : 'none';
    document.getElementById('navManageFee').style.display = (allowed.includes('managefee') && isModuleEnabledByPlan('managefee')) ? 'flex' : 'none';
    document.getElementById('navAttendance').style.display = (allowed.includes('attendance') && isModuleEnabledByPlan('attendance')) ? 'flex' : 'none';
    document.getElementById('navExams').style.display = (allowed.includes('exams') && isModuleEnabledByPlan('exams')) ? 'flex' : 'none';
    document.getElementById('navSubjects').style.display = allowed.includes('subjects') ? 'flex' : 'none';
    document.getElementById('navResult').style.display = (allowed.includes('result') && isModuleEnabledByPlan('result')) ? 'flex' : 'none';
    document.getElementById('navPromoTransfer').style.display = allowed.includes('promotransfer') ? 'flex' : 'none';
    document.getElementById('navReports').style.display = allowed.includes('reports') ? 'flex' : 'none';
    const staffFullAccess = getRolePermission(currentUser.role, 'staff', 'view');
    document.getElementById('navStaffDirectory').style.display = staffFullAccess ? 'flex' : 'none';
    document.getElementById('navStaffDepts').style.display = getStaffSubpageAccess(currentUser.role, 'staff_depts') ? 'flex' : 'none';
    document.getElementById('navStaffIdcards').style.display = getStaffSubpageAccess(currentUser.role, 'staff_idcards') ? 'flex' : 'none';
    document.getElementById('navStaffPayroll').style.display = getStaffSubpageAccess(currentUser.role, 'staff_payroll') ? 'flex' : 'none';
    document.getElementById('navStaffAttendance').style.display = getStaffAttendanceAccess(currentUser.role) ? 'flex' : 'none';
    document.getElementById('navStaffReports').style.display = getStaffReportsAccess(currentUser.role) ? 'flex' : 'none';
    document.getElementById('navStaffActivity').style.display = getStaffActivityAccess(currentUser.role) ? 'flex' : 'none';
    document.getElementById('navSchoolProfile').style.display = getSetupTabAccess(currentUser.role, 'setup_schoolprofile') ? 'flex' : 'none';
    document.getElementById('navClassesSetup').style.display = getSetupTabAccess(currentUser.role, 'setup_classes') ? 'flex' : 'none';
    document.getElementById('navAcademicYear').style.display = getSetupTabAccess(currentUser.role, 'setup_academicyear') ? 'flex' : 'none';
    document.getElementById('navFeeStructureSetup').style.display = getSetupTabAccess(currentUser.role, 'setup_feestructure') ? 'flex' : 'none';
    document.getElementById('navPromotions').style.display = 'none'; /* folded into Promotion & Transfer > Year-end Promotion */
    document.getElementById('navRefundPolicy').style.display = currentUser.role === 'Admin' ? 'flex' : 'none';
    document.getElementById('navDeletedItems').style.display = ['Admin','Principal'].includes(currentUser.role) ? 'flex' : 'none';   // Admin only: the refund limit is not shown to other roles
    document.getElementById('navUsersRoles').style.display = currentUser.role === 'Admin' ? 'flex' : 'none';
    document.getElementById('navStudentParentLogins').style.display = currentUser.role === 'Admin' ? 'flex' : 'none';
    document.getElementById('navRolesPermissions').style.display = currentUser.role === 'Admin' ? 'flex' : 'none';
    document.getElementById('navAdminTools2').style.display = currentUser.role === 'Admin' ? 'flex' : 'none';
    { const b = document.getElementById('applyLeaveBtn'); if(b) b.style.display = !['Student','Parent'].includes(currentUser.role) ? 'flex' : 'none'; }
    document.getElementById('navInventory').style.display = allowed.includes('inventory') ? 'flex' : 'none';
    document.getElementById('navTimetable').style.display = allowed.includes('timetable') ? 'flex' : 'none';
    document.getElementById('navSyllabus').style.display = allowed.includes('syllabus') ? 'flex' : 'none';
    document.getElementById('navTransport').style.display = (allowed.includes('transport') && isModuleEnabledByPlan('transport')) ? 'flex' : 'none';
    document.getElementById('navLibrary').style.display = (allowed.includes('library') && isModuleEnabledByPlan('library')) ? 'flex' : 'none';
    document.getElementById('navHostel').style.display = allowed.includes('hostel') ? 'flex' : 'none';
    { const b = document.getElementById('navAdmRetention'); if(b) b.style.display = (allowed.includes('adm_retention') && typeof window.initAdmRetentionView === 'function' && isAddonOn('retention')) ? 'flex' : 'none'; }   /* Admissions & Retention add-on */
    { const b = document.getElementById('navLearnSupport'); if(b) b.style.display = ((allowed.includes('learn_support') || allowed.includes('question_review')) && typeof window.initLearnSupportView === 'function' && isAddonOn('learnsupport') && (typeof window.lsVisible !== 'function' || window.lsVisible())) ? 'flex' : 'none'; if(window.lsRecheckVisible) window.lsRecheckVisible(); }   /* Learning Support add-on (teachers see it once the Admin switches it on) */
    { const b = document.getElementById('navSpoken'); if(b) b.style.display = (allowed.includes('spoken_english') && typeof window.initSpokenView === 'function' && isAddonOn('spoken') && (typeof window.seVisible !== 'function' || window.seVisible())) ? 'flex' : 'none'; }   /* Spoken English add-on (hidden from teachers/students until the school opens it) */
    { const b = document.getElementById('navStaffAppraisal'); if(b) b.style.display = (allowed.includes('staff_appraisal') && typeof window.initAppraisalView === 'function' && isAddonOn('appraisal')) ? 'flex' : 'none'; }   /* Teacher Profiles & Growth add-on */
    { const b = document.getElementById('navScouts'); if(b) b.style.display = 'none'; if(allowed.includes('scouts') && isAddonOn('scouts') && window.sgRefreshNav) window.sgRefreshNav(); }  /* shown only to Admin and to teachers who lead a unit, and only when the school has the add-on switched on */
    document.getElementById('navAccounting').style.display = allowed.includes('accounting') ? 'flex' : 'none';
    document.getElementById('navAnnouncements').style.display = allowed.includes('announcements') ? 'flex' : 'none';
    document.getElementById('navInbox').style.display = allowed.includes('inbox') ? 'flex' : 'none';
    document.getElementById('navNoticeBoard').style.display = allowed.includes('noticeboard') ? 'flex' : 'none';
    document.getElementById('navWebsite').style.display = (allowed.includes('websiteinquiries') || allowed.includes('websitegallery')) ? 'flex' : 'none';
    document.getElementById('navContactVendor').style.display = allowed.includes('contactvendor') ? 'flex' : 'none';
    document.getElementById('navMyProfile').style.display = allowed.includes('myprofile') ? 'flex' : 'none';
    document.getElementById('sbUserName').textContent = currentUser.name;
    document.getElementById('sbUserRole').textContent = currentUser.role;
    updateSidebarAvatar();
    applyButtonLevelPermissions();
    updateSbSectionVisibility();
  }
  // Gates the handful of "+ Add / Import / Export" buttons that live in a
  // view's static header (so they're not re-rendered per navigation the way
  // a table's per-row Edit/Delete buttons are) — those get hidden here once,
  // right alongside the sidebar links, using the exact same permission
  // checks. Per-row buttons inside dynamically-rendered tables are instead
  // gated inline, at the point each row's HTML is built.
  function applyButtonLevelPermissions(){
    const setBtn = (id, allowed) => { const el = document.getElementById(id); if(el) el.style.display = allowed ? '' : 'none'; };
    setBtn('btnAddStudent', canDo('admissions','create'));
    setBtn('btnImportStudents', canDo('admissions','create'));
    setBtn('btnExportStudentsExcel', canDo('admissions','print'));
    setBtn('btnExportStudentsPDF', canDo('admissions','print'));
    setBtn('btnAddStaff', canDo('staff','create'));
    setBtn('btnImportStaff', canDo('staff','create'));
  }
  // The picture to show for the signed-in person: the photo they uploaded
  // themselves on My Account, otherwise the photo on their Staff record
  // (linked through staff.linkedUserId), otherwise initials.
  function myAvatarPhoto(){
    if(!currentUser) return '';
    if(currentUser.photo) return currentUser.photo;
    const st = (typeof staffList !== 'undefined' ? staffList : []).find(x => x.linkedUserId === currentUser.id);
    return (st && st.photo) || '';
  }
  function myInitials(){
    return ((currentUser && currentUser.name) || '?').trim().split(/\s+/).map(w => w[0]).slice(0,2).join('').toUpperCase() || '?';
  }
  function updateSidebarAvatar(){
    const el = document.getElementById('sbUserAvatar');
    if(!el) return;
    const photo = myAvatarPhoto();
    if(photo){
      el.innerHTML = `<img src="${photo}" alt="" style="width:100%; height:100%; object-fit:cover;">`;
    }else{
      el.textContent = myInitials();
    }
  }

  /* ===== VIEW SWITCHING ===== */
  