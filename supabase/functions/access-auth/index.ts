// Compatibility for old clients after the Hub cutover.
Deno.serve(() => Response.json({ok:false, message:'Use a Área de acesso do CEO Club Hub.'}, {
  status:410, headers:{'Cache-Control':'no-store'}
}));
