/*************************************************************************
* ADOBE CONFIDENTIAL
* ___________________
*
* Copyright 2015 Adobe Systems Incorporated
* All Rights Reserved.
*
* NOTICE: All information contained herein is, and remains the property
* of Adobe Systems Incorporated and its suppliers, if any. The intellectual
* and technical concepts contained herein are proprietary to Adobe Systems
* Incorporated and its suppliers and are protected by all applicable
* intellectual property laws, including trade secret and copyright laws.
* Dissemination of this information or reproduction of this material
* is strictly forbidden unless prior written permission is obtained
* from Adobe Systems Incorporated.
*************************************************************************/
(function(){var t;function n(t){return typeof t==="function"}function r(t){var n=new CSInterface;return n.evalScript(t)}var e=function(){function t(){this._apiVersion=void 0;this._apiVersion=10}return t.prototype.getScope=function(){return this._apiVersion<10?void 0:new CSInterface.prototype.constructor.Scope},t.prototype.constructor=function(){return this._apiVersion},t}();t=CSInterface=e;t.prototype.constructor=t;t.prototype.evalScript=function(t,n){void 0===n&&(n=null);if(window.__adobe_cep__)return window.__adobe_cep__.evalScript(t,n);n&&n("")},t.prototype.getWindowWidth=function(){return window.__adobe_cep__?window.__adobe_cep__.getWindowWidth():0},t.prototype.getWindowHeight=function(){return window.__adobe_cep__?window.__adobe_cep__.getWindowHeight():0},t.prototype.resizeContent=function(t,n){window.__adobe_cep__&&window.__adobe_cep__.resizeContent(t,n)},t.prototype.getSystemPath=function(t){return window.__adobe_cep__?window.__adobe_cep__.getSystemPath(t):""},t.prototype.openURLInDefaultBrowser=function(t){window.__adobe_cep__&&window.__adobe_cep__.openURLInDefaultBrowser(t)},t.prototype.getExtensionID=function(){return window.__adobe_cep__?window.__adobe_cep__.getExtensionId():""},t.prototype.getHostEnvironment=function(){return window.__adobe_cep__?JSON.parse(window.__adobe_cep__.getHostEnvironment()):null},typeof CSInterface==="undefined"&&(window.CSInterface=t)})();
