/* Staging preview helper: picks ?locale=xx for the mock WordPress widget container. */
(function () {
  var locale = new URLSearchParams(window.location.search).get('locale');
  if (locale && /^[a-z]{2}$/.test(locale)) {
    document.querySelectorAll('[data-dmdwarrior-ai]').forEach(function (el) {
      el.setAttribute('data-locale', locale);
    });
  }
})();
