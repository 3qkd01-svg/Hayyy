import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';

const captured=gunzipSync(await readFile(new URL('./fixtures/dmsol-vant-vendor.js.gz',import.meta.url)));
const provenance=JSON.parse(await readFile(new URL('./fixtures/dmsol-vant-vendor.json',import.meta.url),'utf8'));
if(createHash('sha256').update(captured).digest('hex')!==provenance.sha256)throw Error('CAPTURED_VENDOR_HASH_MISMATCH');
const vendor=captured.toString('utf8');
function mountVantApp({label, visible}) {
      const modules = window.fixtureModules, cache = {};
      function require(id) {
        if (cache[id]) return cache[id].exports;
        if (!modules[id]) throw Error('Missing public vendor module: ' + id);
        const module = cache[id] = {i: id, l: false, exports: {}};
        modules[id].call(module.exports, module, module.exports, require); module.l = true;
        return module.exports;
      }
      require.m = modules; require.c = cache; require.p = '';
      require.o = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
      require.d = (value, key, getter) => { if (!require.o(value, key)) Object.defineProperty(value, key, {enumerable: true, get: getter}); };
      require.r = value => { if (typeof Symbol !== 'undefined' && Symbol.toStringTag) Object.defineProperty(value, Symbol.toStringTag, {value: 'Module'}); Object.defineProperty(value, '__esModule', {value: true}); };
      require.n = value => { const get = value && value.__esModule ? () => value.default : () => value; require.d(get, 'a', get); return get; };
      require.t = (value, mode) => {
        if (mode & 1) value = require(value);
        if (mode & 8 || mode & 4 && value && value.__esModule) return value;
        const result = Object.create(null); require.r(result); Object.defineProperty(result, 'default', {enumerable: true, value});
        if (mode & 2 && typeof value !== 'string') for (const key in value) require.d(result, key, () => value[key]);
        return result;
      };
      const Vue = require('2b0e').default, Form = require('772a').a, Field = require('565f').a, Button = require('b650').a;
      Vue.config.productionTip = false; Vue.config.devtools = false;
      window.fixtureSubmits = 0; window.fixtureEntryOpens = 0;
      window.fixtureRoot = new Vue({
        el: '#app',
        beforeCreate() { this.$store = {getters: {'user/loginStatus': false}}; },
        data: () => ({opened: visible, username: '', password: ''}),
        methods: {
          login() { window.fixtureSubmits++; this.$store.getters['user/loginStatus'] = true; },
          open() { window.fixtureEntryOpens++; this.opened = true; }
        },
        render(h) {
          return h('div', {attrs: {id: 'app'}}, [
            this.opened ? null : h('header', [h('span', {on: {click: this.open}}, 'Đăng nhập')]),
            this.opened ? h(Form, {ref: 'loginForm', on: {submit: this.login}}, [
              h(Field, {props: {name: 'Tài khoản', value: this.username, rules: [{required: true}]}, attrs: {autocomplete: 'off', placeholder: 'Nhập tài khoản'}, on: {input: value => { this.username = value; }}}),
              h(Field, {props: {type: 'password', name: 'Mật khẩu', value: this.password, rules: [{required: true}]}, attrs: {autocomplete: 'off', placeholder: 'Nhập mật khẩu'}, on: {input: value => { this.password = value; }}}),
              h('div', {class: 'btns'}, [h(Button, {class: 'loginBtn', props: {nativeType: 'submit'}}, label)])
            ]) : null
          ]);
        }
      });

}
export async function installVantFixture(context, {label = 'Click để đăng nhập', visible = false} = {}) {
  const requests = [];
  const settings = JSON.stringify({label, visible}).replaceAll('<', '\u003c');
  const body = '<!doctype html><div id="app"></div><script>window.fixtureModules={};window.webpackJsonp=[];window.webpackJsonp.push=payload=>Object.assign(window.fixtureModules,payload[1]);</script>' +
    '<script src="/fixture-vendor.js"></script><script>(' + mountVantApp.toString() + ')(' + settings + ');</script>';
  await context.route('**/*', route => {
    const request = route.request(); requests.push({method: request.method(), url: request.url()});
    if (new URL(request.url()).pathname === '/fixture-vendor.js') return route.fulfill({contentType: 'application/javascript', body: vendor});
    return route.fulfill({contentType: 'text/html; charset=utf-8', body});
  });
  return requests;
}
export async function createVantFixture(options = {}) {
  const browser = await chromium.launch({executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox']});
  try {
    const context = await browser.newContext({viewport: {width: 500, height: 1200}}), page = await context.newPage();
    const requests = await installVantFixture(context, options);
    await page.goto('https://vant.fixture.invalid/mobile/#/');
    return {browser, context, page, requests, close: () => browser.close()};
  } catch (error) { await browser.close(); throw error; }
}
