<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<title>Push-Pull</title>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
<style>
@media only screen and (max-width: 600px) {
.inner-body { width: 100% !important; }
.footer { width: 100% !important; }
.content-cell { padding: 24px !important; }
.header-cell { padding: 24px !important; }
}

@media only screen and (max-width: 500px) {
.button { width: 100% !important; }
}

@media (prefers-color-scheme: dark) {
body, .wrapper, .body { background-color: #141416 !important; }
.inner-body { background-color: #1a1a1c !important; border-color: #2a2a2d !important; box-shadow: none !important; }
.content-cell { color: #f0f0f0 !important; }
.content-cell p, .content-cell li { color: #f0f0f0 !important; }
.content-cell h1, .content-cell h2, .content-cell h3 { color: #ffffff !important; }
.content-cell a:not(.button) { color: #d4ff00 !important; }
.content-cell strong, .content-cell b { color: #ffffff !important; }
.header-wordmark { color: #f0f0f0 !important; }
.header-accent { color: #d4ff00 !important; }
.button-primary { background-color: #d4ff00 !important; color: #141416 !important; border-color: #d4ff00 !important; }
.footer p, .footer .footer-tagline, .footer .footer-copy { color: #888 !important; }
.footer a { color: #888 !important; }
.panel { border-left-color: #d4ff00 !important; }
.panel-content, .panel-content p { background-color: #232325 !important; color: #f0f0f0 !important; }
.subcopy { border-top-color: #2a2a2d !important; }
.subcopy p { color: #888 !important; }
}
</style>
{!! $head ?? '' !!}
</head>
<body>

<table class="wrapper" width="100%" cellpadding="0" cellspacing="0" role="presentation">
<tr>
<td align="center">
<table class="content" width="100%" cellpadding="0" cellspacing="0" role="presentation">
{!! $header ?? '' !!}

<!-- Email Body -->
<tr>
<td class="body" width="100%" cellpadding="0" cellspacing="0" style="border: hidden !important;">
<table class="inner-body" align="center" width="570" cellpadding="0" cellspacing="0" role="presentation">
<!-- Body content -->
<tr>
<td class="content-cell">
{!! Illuminate\Mail\Markdown::parse($slot) !!}

{!! $subcopy ?? '' !!}
</td>
</tr>
</table>
</td>
</tr>

{!! $footer ?? '' !!}
</table>
</td>
</tr>
</table>
</body>
</html>
