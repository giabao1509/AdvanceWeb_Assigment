(() => {
  const menus = [...document.querySelectorAll("[data-header-menu]")];
  for (const menu of menus)
    menu.addEventListener("toggle", () => {
      if (menu.open)
        for (const other of menus) if (other !== menu) other.open = false;
    });
  document.addEventListener("click", (event) => {
    for (const menu of menus)
      if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape")
      for (const menu of menus)
        if (menu.open) {
          menu.open = false;
          menu.querySelector("summary").focus();
        }
  });
})();
