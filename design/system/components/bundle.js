/* @ds-bundle: {"format": 4, "namespace": "Tenzen", "components": [{"name": "Icon"}, {"name": "Logo"}, {"name": "Button"}, {"name": "Badge"}, {"name": "Chip"}, {"name": "Tabs"}, {"name": "ToggleGroup"}, {"name": "TextField"}, {"name": "Select"}, {"name": "Checkbox"}, {"name": "ProgressBar"}, {"name": "Stepper"}, {"name": "Card"}, {"name": "Trend"}, {"name": "StatCard"}, {"name": "ProductCard"}, {"name": "DataTable"}, {"name": "SideNav"}, {"name": "TopBar"}, {"name": "Pagination"}, {"name": "Breadcrumb"}, {"name": "Accordion"}, {"name": "ChatMessage"}, {"name": "HelpCard"}, {"name": "ActivityFeed"}]} */
(function () {
  var React = window.React;
  var h = React.createElement;
  var useState = React.useState;
  var ICONS = {"layout-grid": "<svg class=\"lucide lucide-layout-grid\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\" /><rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\" />", "package": "<svg class=\"lucide lucide-package\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\" /><path d=\"M12 22V12\" /><path d=\"m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7\" /><path d=\"m7.5 4.27 9 5.15\" />", "file-text": "<svg class=\"lucide lucide-file-text\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z\" /><path d=\"M14 2v4a2 2 0 0 0 2 2h4\" /><path d=\"M10 9H8\" /><path d=\"M16 13H8\" /><path d=\"M16 17H8\" />", "shopping-cart": "<svg class=\"lucide lucide-shopping-cart\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"8\" cy=\"21\" r=\"1\" /><circle cx=\"19\" cy=\"21\" r=\"1\" /><path d=\"M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12\" />", "shield-check": "<svg class=\"lucide lucide-shield-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\" /><path d=\"m9 12 2 2 4-4\" />", "chart-no-axes-column": "<svg class=\"lucide lucide-chart-no-axes-column\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><line x1=\"18\" x2=\"18\" y1=\"20\" y2=\"10\" /><line x1=\"12\" x2=\"12\" y1=\"20\" y2=\"4\" /><line x1=\"6\" x2=\"6\" y1=\"20\" y2=\"14\" />", "building-2": "<svg class=\"lucide lucide-building-2\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z\" /><path d=\"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2\" /><path d=\"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2\" /><path d=\"M10 6h4\" /><path d=\"M10 10h4\" /><path d=\"M10 14h4\" /><path d=\"M10 18h4\" />", "wallet": "<svg class=\"lucide lucide-wallet\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1\" /><path d=\"M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4\" />", "settings": "<svg class=\"lucide lucide-settings\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z\" /><circle cx=\"12\" cy=\"12\" r=\"3\" />", "circle-help": "<svg class=\"lucide lucide-circle-help\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\" /><path d=\"M12 17h.01\" />", "search": "<svg class=\"lucide lucide-search\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"11\" cy=\"11\" r=\"8\" /><path d=\"m21 21-4.3-4.3\" />", "bell": "<svg class=\"lucide lucide-bell\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9\" /><path d=\"M10.3 21a1.94 1.94 0 0 0 3.4 0\" />", "user": "<svg class=\"lucide lucide-user\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2\" /><circle cx=\"12\" cy=\"7\" r=\"4\" />", "globe": "<svg class=\"lucide lucide-globe\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20\" /><path d=\"M2 12h20\" />", "download": "<svg class=\"lucide lucide-download\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\" /><polyline points=\"7 10 12 15 17 10\" /><line x1=\"12\" x2=\"12\" y1=\"15\" y2=\"3\" />", "truck": "<svg class=\"lucide lucide-truck\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2\" /><path d=\"M15 18H9\" /><path d=\"M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14\" /><circle cx=\"17\" cy=\"18\" r=\"2\" /><circle cx=\"7\" cy=\"18\" r=\"2\" />", "message-square": "<svg class=\"lucide lucide-message-square\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\" />", "trending-up": "<svg class=\"lucide lucide-trending-up\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><polyline points=\"22 7 13.5 15.5 8.5 10.5 2 17\" /><polyline points=\"16 7 22 7 22 13\" />", "trending-down": "<svg class=\"lucide lucide-trending-down\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><polyline points=\"22 17 13.5 8.5 8.5 13.5 2 7\" /><polyline points=\"16 17 22 17 22 11\" />", "circle-check-big": "<svg class=\"lucide lucide-circle-check-big\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M21.801 10A10 10 0 1 1 17 3.335\" /><path d=\"m9 11 3 3L22 4\" />", "circle-x": "<svg class=\"lucide lucide-circle-x\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"m15 9-6 6\" /><path d=\"m9 9 6 6\" />", "ellipsis-vertical": "<svg class=\"lucide lucide-ellipsis-vertical\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"1\" /><circle cx=\"12\" cy=\"5\" r=\"1\" /><circle cx=\"12\" cy=\"19\" r=\"1\" />", "filter": "<svg class=\"lucide lucide-filter\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><polygon points=\"22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3\" />", "external-link": "<svg class=\"lucide lucide-external-link\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M15 3h6v6\" /><path d=\"M10 14 21 3\" /><path d=\"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6\" />", "star": "<svg class=\"lucide lucide-star\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z\" />", "arrow-right": "<svg class=\"lucide lucide-arrow-right\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M5 12h14\" /><path d=\"m12 5 7 7-7 7\" />", "chevron-down": "<svg class=\"lucide lucide-chevron-down\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"m6 9 6 6 6-6\" />", "chevron-right": "<svg class=\"lucide lucide-chevron-right\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"m9 18 6-6-6-6\" />", "chevron-left": "<svg class=\"lucide lucide-chevron-left\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"m15 18-6-6 6-6\" />", "plus": "<svg class=\"lucide lucide-plus\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M5 12h14\" /><path d=\"M12 5v14\" />", "send": "<svg class=\"lucide lucide-send\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z\" /><path d=\"m21.854 2.147-10.94 10.939\" />", "map-pin": "<svg class=\"lucide lucide-map-pin\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0\" /><circle cx=\"12\" cy=\"10\" r=\"3\" />", "users": "<svg class=\"lucide lucide-users\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\" /><circle cx=\"9\" cy=\"7\" r=\"4\" /><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\" /><path d=\"M16 3.13a4 4 0 0 1 0 7.75\" />", "clock": "<svg class=\"lucide lucide-clock\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><polyline points=\"12 6 12 12 16 14\" />", "paperclip": "<svg class=\"lucide lucide-paperclip\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48\" />", "calendar": "<svg class=\"lucide lucide-calendar\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M8 2v4\" /><path d=\"M16 2v4\" /><rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\" /><path d=\"M3 10h18\" />", "check": "<svg class=\"lucide lucide-check\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M20 6 9 17l-5-5\" />", "x": "<svg class=\"lucide lucide-x\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M18 6 6 18\" /><path d=\"m6 6 12 12\" />", "info": "<svg class=\"lucide lucide-info\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><path d=\"M12 16v-4\" /><path d=\"M12 8h.01\" />", "circle-alert": "<svg class=\"lucide lucide-circle-alert\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><circle cx=\"12\" cy=\"12\" r=\"10\" /><line x1=\"12\" x2=\"12\" y1=\"8\" y2=\"12\" /><line x1=\"12\" x2=\"12.01\" y1=\"16\" y2=\"16\" />", "zap": "<svg class=\"lucide lucide-zap\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z\" />", "layers": "<svg class=\"lucide lucide-layers\" xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" ><path d=\"m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z\" /><path d=\"m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65\" /><path d=\"m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65\" />"};

  function cx() {
    var out = [];
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) out.push(arguments[i]);
    return out.join(' ');
  }
  function rest(props, keys) {
    var o = {};
    for (var k in props) if (keys.indexOf(k) < 0) o[k] = props[k];
    return o;
  }

  function Icon(p) {
    var size = p.size || 16;
    return h('svg', {
      className: cx('tz-icon', p.className), width: size, height: size, viewBox: '0 0 24 24',
      fill: 'none', stroke: 'currentColor', strokeWidth: p.strokeWidth || 2, strokeLinecap: 'round',
      strokeLinejoin: 'round', 'aria-hidden': p.label ? undefined : 'true', role: p.label ? 'img' : undefined,
      'aria-label': p.label, dangerouslySetInnerHTML: { __html: ICONS[p.name] || '' }
    });
  }

  function Logo(p) {
    var mark = h('span', { className: 'tz-logo-mark', style: p.size ? { width: p.size, height: p.size } : null }, h(Icon, { name: 'globe', size: Math.round((p.size || 32) * 0.56) }));
    if (p.markOnly) return mark;
    return h('span', { className: cx('tz-logo', p.inverse && 'tz-logo-inverse') }, mark, h('span', { className: 'tz-logo-word' }, 'Tenzen'));
  }

  function Button(p) {
    var variant = p.variant || 'secondary';
    var other = rest(p, ['variant', 'size', 'icon', 'iconRight', 'block', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, other, {
      className: cx('tz-btn', 'tz-btn-' + variant, p.size === 'lg' && 'tz-btn-lg', p.size === 'sm' && 'tz-btn-sm', p.block && 'tz-btn-block', !p.children && 'tz-btn-icon', p.className)
    }), p.icon && h(Icon, { name: p.icon }), p.children, p.iconRight && h(Icon, { name: p.iconRight }));
  }

  function Badge(p) {
    return h('span', { className: cx('tz-badge', 'tz-badge-' + (p.tone || 'neutral'), p.dot && 'tz-badge-dot', p.className) }, p.icon && h(Icon, { name: p.icon, size: 12 }), p.children);
  }

  function Chip(p) {
    return h('span', { className: cx('tz-chip', 'tz-chip-' + (p.variant || 'tint'), p.className) },
      p.icon && h(Icon, { name: p.icon, size: 12 }), p.children,
      p.onRemove && h('button', { type: 'button', className: 'tz-chip-x', onClick: p.onRemove, 'aria-label': 'Remove ' + (typeof p.children === 'string' ? p.children : 'filter') }, h(Icon, { name: 'x', size: 12 })));
  }

  function Tabs(p) {
    var st = useState(p.defaultValue || (p.items[0] && p.items[0].value));
    var val = p.value !== undefined ? p.value : st[0];
    var variant = p.variant || 'segmented';
    return h('div', { className: cx('tz-tabs', 'tz-tabs-' + variant, p.className), role: 'tablist' }, p.items.map(function (it) {
      var on = it.value === val;
      return h('button', { key: it.value, type: 'button', role: 'tab', 'aria-selected': on, className: cx('tz-tab', on && 'is-active'),
        onClick: function () { st[1](it.value); p.onChange && p.onChange(it.value); } }, it.icon && h(Icon, { name: it.icon }), it.label);
    }));
  }

  function ToggleGroup(p) {
    var st = useState(p.defaultValue || p.items[0].value);
    var val = p.value !== undefined ? p.value : st[0];
    return h('div', { className: 'tz-toggle-group', role: 'group', 'aria-label': p.label }, p.items.map(function (it) {
      var on = it.value === val;
      return h('button', { key: it.value, type: 'button', 'aria-pressed': on, className: cx('tz-toggle', on && 'is-on'),
        onClick: function () { st[1](it.value); p.onChange && p.onChange(it.value); } }, it.label);
    }));
  }

  var fid = 0;
  function Field(p, control) {
    return h('label', { className: cx('tz-field', p.className) },
      p.label && h('span', { className: 'tz-field-label' }, p.label), control,
      p.hint && h('span', { className: cx('tz-field-hint', p.error && 'is-error') }, p.hint));
  }
  function TextField(p) {
    var other = rest(p, ['label', 'hint', 'error', 'icon', 'prefix', 'variant', 'className', 'multiline', 'rows']);
    var input = p.multiline ? h('textarea', Object.assign({ rows: p.rows || 3 }, other, { className: 'tz-input-el' }))
      : h('input', Object.assign({ type: 'text' }, other, { className: 'tz-input-el', 'aria-invalid': p.error ? 'true' : undefined }));
    var box = h('span', { className: cx('tz-input', p.variant === 'search' && 'tz-input-search', p.multiline && 'tz-input-multi', p.error && 'is-error') },
      p.icon && h(Icon, { name: p.icon }), p.prefix && h('span', { className: 'tz-input-prefix' }, p.prefix), input);
    return Field(p, box);
  }

  function Select(p) {
    var other = rest(p, ['label', 'hint', 'options', 'className']);
    var box = h('span', { className: 'tz-input tz-select' },
      h('select', Object.assign({}, other, { className: 'tz-input-el' }), p.options.map(function (o) {
        var v = typeof o === 'string' ? o : o.value; var l = typeof o === 'string' ? o : o.label;
        return h('option', { key: v, value: v }, l);
      })), h(Icon, { name: 'chevron-down' }));
    return Field(p, box);
  }

  function Checkbox(p) {
    var other = rest(p, ['label', 'count', 'className', 'icon']);
    return h('label', { className: cx('tz-check', p.className) },
      h('input', Object.assign({ type: 'checkbox' }, other)), h('span', { className: 'tz-check-box', 'aria-hidden': 'true' }, h(Icon, { name: 'check', size: 12, strokeWidth: 3 })),
      p.icon && h(Icon, { name: p.icon, className: 'tz-check-icon' }),
      h('span', { className: 'tz-check-label' }, p.label), p.count != null && h('span', { className: 'tz-check-count' }, p.count));
  }

  function ProgressBar(p) {
    var v = Math.max(0, Math.min(100, p.value || 0));
    return h('div', { className: 'tz-progress' },
      (p.label || p.showValue) && h('div', { className: 'tz-progress-head' }, h('span', null, p.label), p.showValue && h('span', { className: 'tz-progress-val' }, v + '% Complete')),
      h('div', { className: 'tz-progress-track', role: 'progressbar', 'aria-valuenow': v, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': p.label || 'Progress' },
        h('div', { className: 'tz-progress-fill', style: { width: v + '%' } })));
  }

  function Stepper(p) {
    return h('ol', { className: 'tz-stepper' }, p.steps.map(function (s, i) {
      var state = i < p.current ? 'done' : i === p.current ? 'current' : 'todo';
      return h('li', { key: i, className: 'tz-step is-' + state, 'aria-current': state === 'current' ? 'step' : undefined },
        h('span', { className: 'tz-step-num' }, state === 'done' ? h(Icon, { name: 'check', size: 16, strokeWidth: 3 }) : i + 1),
        h('span', { className: 'tz-step-text' }, h('span', { className: 'tz-step-kicker' }, 'STEP ' + (i + 1)), h('span', { className: 'tz-step-label' }, s)));
    }));
  }

  function Card(p) {
    var other = rest(p, ['title', 'subtitle', 'actions', 'tone', 'className', 'children', 'padded']);
    return h('section', Object.assign({}, other, { className: cx('tz-card', p.tone && 'tz-card-' + p.tone, p.className) }),
      (p.title || p.actions) && h('header', { className: 'tz-card-head' },
        h('div', null, p.title && h('h3', { className: 'tz-card-title' }, p.title), p.subtitle && h('p', { className: 'tz-card-sub' }, p.subtitle)),
        p.actions && h('div', { className: 'tz-card-actions' }, p.actions)),
      p.children);
  }

  function Trend(p) {
    var down = p.direction === 'down';
    return h('span', { className: cx('tz-trend', 'tz-trend-' + (p.tone || (down ? 'down' : 'up'))) }, h(Icon, { name: down ? 'trending-down' : 'trending-up', size: 12 }), p.children);
  }

  function StatCard(p) {
    return h('div', { className: cx('tz-card', 'tz-stat', p.className) },
      h('div', { className: 'tz-stat-head' }, h('span', { className: 'tz-stat-label' }, p.label), p.icon && h('span', { className: 'tz-icon-tile' }, h(Icon, { name: p.icon }))),
      h('div', { className: 'tz-stat-row' }, h('span', { className: 'tz-stat-value' }, p.value), p.trend && h(Trend, { direction: p.trendDirection, tone: p.trendTone }, p.trend)));
  }

  function ProductCard(p) {
    return h('article', { className: 'tz-card tz-product' },
      h('div', { className: 'tz-product-media' }, p.image && h('img', { src: p.image, alt: p.imageAlt || '' }), p.verified && h('span', { className: 'tz-product-verified' }, h(Chip, { icon: 'shield-check', variant: 'surface' }, 'Verified'))),
      h('div', { className: 'tz-product-body' },
        h('span', { className: 'tz-product-cat' }, p.category),
        h('h4', { className: 'tz-product-name', title: p.name }, p.name),
        h('dl', { className: 'tz-kv' }, h('dt', null, 'Price'), h('dd', null, p.price), h('dt', null, 'MOQ'), h('dd', null, p.moq)),
        h('div', { className: 'tz-product-actions' }, h(Button, { variant: 'primary', block: true, onClick: p.onContact }, 'Contact Supplier'), h(Button, { icon: 'external-link', 'aria-label': 'Open product', onClick: p.onOpen }))));
  }

  function DataTable(p) {
    return h('div', { className: 'tz-table-wrap' }, h('table', { className: 'tz-table' },
      h('thead', null, h('tr', null, p.columns.map(function (c) { return h('th', { key: c.key, style: { textAlign: c.align || 'left', width: c.width } }, c.label); }))),
      h('tbody', null, p.rows.map(function (r, i) {
        return h('tr', { key: r.id || i }, p.columns.map(function (c) {
          return h('td', { key: c.key, style: { textAlign: c.align || 'left' } }, c.render ? c.render(r) : r[c.key]);
        }));
      }))));
  }

  function SideNav(p) {
    return h('nav', { className: 'tz-sidenav', 'aria-label': 'Main' },
      h('div', { className: 'tz-sidenav-top' }, h(Logo, { markOnly: true, size: 40 })),
      p.portal && h('button', { type: 'button', className: 'tz-portal' }, h(Icon, { name: 'users' }), h('span', null, p.portal), h(Icon, { name: 'chevron-down' })),
      h('ul', { className: 'tz-sidenav-list' }, p.items.map(function (it) {
        return h('li', { key: it.label }, h('a', { href: it.href || '#', className: cx('tz-navitem', it.label === p.active && 'is-active'), 'aria-current': it.label === p.active ? 'page' : undefined, onClick: function (e) { if (!it.href) e.preventDefault(); } }, h(Icon, { name: it.icon }), it.label));
      })),
      p.footer && h('div', { className: 'tz-sidenav-foot' }, p.footer));
  }

  function TopBar(p) {
    return h('header', { className: 'tz-topbar' },
      h(Logo, null),
      h('div', { className: 'tz-topbar-search' }, h(TextField, { variant: 'search', icon: 'search', placeholder: p.searchPlaceholder || 'Search products, suppliers, or categories...', 'aria-label': 'Search' })),
      h('div', { className: 'tz-topbar-tools' },
        h('button', { type: 'button', className: 'tz-topbar-currency' }, h(Icon, { name: 'globe' }), p.currency || 'USD', h(Icon, { name: 'chevron-down', size: 12 })),
        h(Button, { iconRight: 'chevron-down' }, p.portal || 'Buyer Portal'),
        h(Button, { variant: 'ghost', icon: 'bell', 'aria-label': 'Notifications' }),
        h(Button, { variant: 'ghost', icon: 'circle-help', 'aria-label': 'Help' }),
        h(Button, { variant: 'ghost', icon: 'user', 'aria-label': 'Account' })));
  }

  function Pagination(p) {
    var pages = [];
    var total = p.total, cur = p.page;
    [1, 2, 3].forEach(function (n) { if (n <= total) pages.push(n); });
    if (cur > 3 && cur < total) pages.push(cur);
    if (total > 4) { pages.push('…'); pages.push(total); }
    return h('nav', { className: 'tz-pagination', 'aria-label': 'Pagination' },
      h(Button, { icon: 'chevron-left', 'aria-label': 'Previous page', disabled: cur <= 1, size: 'sm' }),
      pages.map(function (n, i) {
        return n === '…' ? h('span', { key: 'e' + i, className: 'tz-page-gap' }, '…') : h('button', { key: n, type: 'button', className: cx('tz-page', n === cur && 'is-current'), 'aria-current': n === cur ? 'page' : undefined, onClick: function () { p.onChange && p.onChange(n); } }, n);
      }),
      h(Button, { icon: 'chevron-right', 'aria-label': 'Next page', disabled: cur >= total, size: 'sm' }));
  }

  function Breadcrumb(p) {
    return h('nav', { className: cx('tz-crumbs', p.caps && 'tz-crumbs-caps'), 'aria-label': 'Breadcrumb' }, h('ol', null, p.items.map(function (it, i) {
      var last = i === p.items.length - 1;
      return h('li', { key: i }, last ? h('span', { 'aria-current': 'page' }, it) : h('a', { href: '#' }, it), !last && h('span', { className: 'tz-crumb-sep', 'aria-hidden': 'true' }, p.caps ? '/' : h(Icon, { name: 'chevron-right', size: 14 })));
    })));
  }

  function Accordion(p) {
    var st = useState(p.defaultOpen != null ? p.defaultOpen : 0);
    return h('div', { className: 'tz-accordion' }, p.items.map(function (it, i) {
      var open = st[0] === i;
      return h('div', { key: i, className: cx('tz-acc-item', open && 'is-open') },
        h('button', { type: 'button', className: 'tz-acc-q', 'aria-expanded': open, onClick: function () { st[1](open ? -1 : i); } }, h('span', null, it.q), h(Icon, { name: 'chevron-down' })),
        open && h('div', { className: 'tz-acc-a' }, it.a));
    }));
  }

  function ChatMessage(p) {
    var mine = p.side === 'outgoing';
    return h('div', { className: cx('tz-msg', mine ? 'tz-msg-out' : 'tz-msg-in') },
      h('div', { className: 'tz-msg-meta' }, h('strong', null, p.author), p.role && h('span', { className: 'tz-msg-role' }, p.role)),
      h('div', { className: 'tz-msg-bubble' }, p.children),
      p.time && h('div', { className: 'tz-msg-time' }, p.time));
  }

  function HelpCard(p) {
    return h('aside', { className: 'tz-helpcard' },
      h('span', { className: 'tz-helpcard-icon' }, h(Icon, { name: p.icon || 'circle-help', size: 20 })),
      h('h3', { className: 'tz-helpcard-title' }, p.title), p.body && h('p', { className: 'tz-helpcard-body' }, p.body),
      p.points && h('ul', { className: 'tz-helpcard-points' }, p.points.map(function (pt, i) { return h('li', { key: i }, h(Icon, { name: pt.icon || 'circle-check-big', className: pt.tone === 'warning' ? 'is-warn' : 'is-ok' }), pt.text); })),
      p.action && h(Button, { variant: 'primary', block: true, onClick: p.onAction }, p.action));
  }

  function ActivityFeed(p) {
    return h('ul', { className: 'tz-feed' }, p.items.map(function (it, i) {
      return h('li', { key: i, className: 'tz-feed-item' },
        h('span', { className: 'tz-feed-dot', 'aria-hidden': 'true' }),
        h('div', null, h('p', { className: 'tz-feed-text' }, it.actor, ' ', h('strong', null, it.action), ' ', h('a', { href: '#' }, it.target)), h('span', { className: 'tz-feed-time' }, it.time)));
    }));
  }

  window.Tenzen = Object.assign(window.Tenzen || {}, {
    Icon: Icon, Logo: Logo, Button: Button, Badge: Badge, Chip: Chip, Tabs: Tabs, ToggleGroup: ToggleGroup,
    TextField: TextField, Select: Select, Checkbox: Checkbox, ProgressBar: ProgressBar, Stepper: Stepper,
    Card: Card, Trend: Trend, StatCard: StatCard, ProductCard: ProductCard, DataTable: DataTable, SideNav: SideNav,
    TopBar: TopBar, Pagination: Pagination, Breadcrumb: Breadcrumb, Accordion: Accordion, ChatMessage: ChatMessage,
    HelpCard: HelpCard, ActivityFeed: ActivityFeed
  });
})();
