import './admin.css';
import {
  onlineEnabled,
  adminGetUser,
  adminSignIn,
  adminSignOut,
  adminStats,
  adminUpdateAttraction,
  adminBuyAttraction,
  adminErrorText,
  type AdminStats,
  type AdminAttractionRow,
} from './online';

const setupEl = document.querySelector<HTMLElement>('#setup')!;
const loginView = document.querySelector<HTMLElement>('#login-view')!;
const panelView = document.querySelector<HTMLElement>('#panel-view')!;
const loginForm = document.querySelector<HTMLFormElement>('#login-form')!;
const loginEmail = document.querySelector<HTMLInputElement>('#login-email')!;
const loginPassword = document.querySelector<HTMLInputElement>('#login-password')!;
const loginBtn = document.querySelector<HTMLButtonElement>('#login-btn')!;
const loginError = document.querySelector<HTMLElement>('#login-error')!;
const adminEmailEl = document.querySelector<HTMLElement>('#admin-email')!;
const btnRefresh = document.querySelector<HTMLButtonElement>('#btn-refresh')!;
const btnLogout = document.querySelector<HTMLButtonElement>('#btn-logout')!;
const statCash = document.querySelector<HTMLElement>('#stat-cash')!;
const statToday = document.querySelector<HTMLElement>('#stat-today')!;
const statTodaySub = document.querySelector<HTMLElement>('#stat-today-sub')!;
const statWeek = document.querySelector<HTMLElement>('#stat-week')!;
const statWeekSub = document.querySelector<HTMLElement>('#stat-week-sub')!;
const attractionsBody = document.querySelector<HTMLElement>('#attractions-body')!;
const panelMsg = document.querySelector<HTMLElement>('#panel-msg')!;
const shopList = document.querySelector<HTMLElement>('#shop-list')!;

// Что можно купить за монеты кассы
const SHOP = [
  { id: 'shooting', name: 'Тир', price: 20, cost: 300 },
  { id: 'bumper', name: 'Автодром', price: 25, cost: 500 },
  { id: 'funhouse', name: 'Комната смеха', price: 15, cost: 400 },
];

let stats: AdminStats | null = null;

function show(el: HTMLElement, visible: boolean) {
  el.style.display = visible ? '' : 'none';
}

function showLogin(message = '') {
  show(setupEl, false);
  show(panelView, false);
  show(loginView, true);
  loginError.textContent = message;
}

function setPanelMessage(text: string) {
  panelMsg.textContent = text;
}

function pluralRides(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'поездка';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'поездки';
  return 'поездок';
}

function renderStats() {
  if (!stats) return;
  statCash.textContent = String(stats.cash);
  statToday.textContent = String(stats.today.rides);
  statTodaySub.textContent = `${pluralRides(stats.today.rides)} · ${stats.today.revenue} монет`;
  statWeek.textContent = String(stats.week.rides);
  statWeekSub.textContent = `${pluralRides(stats.week.rides)} · ${stats.week.revenue} монет`;
  renderAttractions();
  renderShop();
}

function renderAttractions() {
  if (!stats) return;
  attractionsBody.textContent = '';
  for (const row of stats.attractions) {
    attractionsBody.appendChild(buildAttractionRow(row));
  }
}

function buildAttractionRow(row: AdminAttractionRow): HTMLTableRowElement {
  const tr = document.createElement('tr');

  const nameTd = document.createElement('td');
  const nameEl = document.createElement('strong');
  nameEl.textContent = row.name;
  const idEl = document.createElement('span');
  idEl.className = 'att-id';
  idEl.textContent = row.id;
  nameTd.append(nameEl, idEl);

  const priceTd = document.createElement('td');
  const priceWrap = document.createElement('div');
  priceWrap.className = 'price-cell';
  const priceInput = document.createElement('input');
  priceInput.type = 'number';
  priceInput.min = '0';
  priceInput.step = '1';
  priceInput.value = String(row.price);
  priceInput.setAttribute('aria-label', `Цена: ${row.name}`);
  const saveBtn = document.createElement('button');
  saveBtn.className = 'btn-secondary';
  saveBtn.textContent = 'Сохранить';
  saveBtn.addEventListener('click', () => {
    const value = Math.round(Number(priceInput.value));
    if (!Number.isFinite(value) || value < 0) {
      setPanelMessage('Цена должна быть целым числом от 0.');
      return;
    }
    saveBtn.disabled = true;
    void adminUpdateAttraction(row.id, value, row.is_open)
      .then(() => refresh('Цена сохранена.'))
      .catch((e: unknown) => {
        saveBtn.disabled = false;
        setPanelMessage(adminErrorText(e));
      });
  });
  priceWrap.append(priceInput, saveBtn);

  const openTd = document.createElement('td');
  const openLabel = document.createElement('label');
  openLabel.className = 'open-cell';
  const openCheckbox = document.createElement('input');
  openCheckbox.type = 'checkbox';
  openCheckbox.checked = row.is_open;
  const openText = document.createElement('span');
  openText.textContent = row.is_open ? 'Открыт' : 'Закрыт';
  openCheckbox.addEventListener('change', () => {
    const next = openCheckbox.checked;
    openCheckbox.disabled = true;
    void adminUpdateAttraction(row.id, row.price, next)
      .then(() => refresh(next ? 'Аттракцион открыт.' : 'Аттракцион закрыт.'))
      .catch((e: unknown) => {
        openCheckbox.checked = !next;
        openCheckbox.disabled = false;
        setPanelMessage(adminErrorText(e));
      });
  });
  openLabel.append(openCheckbox, openText);

  const todayTd = document.createElement('td');
  todayTd.textContent = `${row.today_rides} · ${row.today_revenue} монет`;

  const weekTd = document.createElement('td');
  weekTd.textContent = `${row.week_rides} · ${row.week_revenue} монет`;

  priceTd.appendChild(priceWrap);
  openTd.appendChild(openLabel);
  tr.append(nameTd, priceTd, openTd, todayTd, weekTd);
  return tr;
}

function renderShop() {
  if (!stats) return;
  shopList.textContent = '';
  for (const item of SHOP) {
    const box = document.createElement('div');
    box.className = 'shop-item';
    const title = document.createElement('strong');
    title.textContent = item.name;
    const info = document.createElement('p');
    info.className = 'muted';
    info.textContent = `Цена билета: ${item.price} монет · Стоимость: ${item.cost} монет`;
    const btn = document.createElement('button');
    btn.className = 'btn-primary';
    const owned = stats.attractions.some((a) => a.id === item.id);
    if (owned) {
      btn.textContent = 'Уже куплен';
      btn.disabled = true;
    } else {
      btn.textContent = `Купить за ${item.cost} монет`;
      btn.disabled = stats.cash < item.cost;
      btn.addEventListener('click', () => {
        if (!window.confirm(`Купить «${item.name}» за ${item.cost} монет из кассы парка?`)) return;
        btn.disabled = true;
        void adminBuyAttraction(item.id, item.name, item.price, item.cost)
          .then(() => refresh(`Куплено: ${item.name}.`))
          .catch((e: unknown) => {
            btn.disabled = false;
            setPanelMessage(adminErrorText(e));
          });
      });
    }
    box.append(title, info, btn);
    shopList.appendChild(box);
  }
}

async function refresh(message = '') {
  try {
    stats = await adminStats();
    renderStats();
    setPanelMessage(message);
  } catch (e) {
    const text = adminErrorText(e);
    if (text.includes('не директор')) {
      await adminSignOut();
      showLogin(text);
      return;
    }
    setPanelMessage(text);
  }
}

async function openPanel() {
  const user = await adminGetUser();
  if (!user) {
    showLogin();
    return;
  }
  adminEmailEl.textContent = user.email ?? '';
  try {
    stats = await adminStats();
  } catch (e) {
    const text = adminErrorText(e);
    if (text.includes('не директор')) {
      await adminSignOut();
      showLogin(text);
      return;
    }
    showLogin(text);
    return;
  }
  show(setupEl, false);
  show(loginView, false);
  show(panelView, true);
  renderStats();
  setPanelMessage('');
}

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loginError.textContent = '';
  loginBtn.disabled = true;
  void adminSignIn(loginEmail.value.trim(), loginPassword.value)
    .then(() => openPanel())
    .catch((err: unknown) => {
      loginError.textContent = adminErrorText(err);
    })
    .finally(() => {
      loginBtn.disabled = false;
    });
});

btnRefresh.addEventListener('click', () => {
  void refresh();
});

btnLogout.addEventListener('click', () => {
  void adminSignOut().then(() => {
    loginPassword.value = '';
    showLogin();
  });
});

if (!onlineEnabled) {
  show(setupEl, true);
} else {
  void openPanel();
}

