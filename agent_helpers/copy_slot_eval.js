// Checks the panel heading, the "Copy settings from" button and the bottom reset button.
(async () => {
  const st = SIM.state, out = [];
  const panel = document.getElementById('panel');
  const heading = () => panel.querySelector(':scope > .heading').textContent;
  const copyBtn = [...panel.querySelectorAll(':scope > .row button')].find(b => b.textContent.startsWith('Copy'));
  out.push(`heading '${heading()}', button '${copyBtn.textContent}', last child: '${panel.lastElementChild.textContent}'`);
  st.slots.B.scope.D = 203; st.slots.B.collimation.primary[0] = 0.5;
  copyBtn.click();
  out.push(`after copy A: D ${st.slots.A.scope.D} mirror ${st.slots.A.scope.mirror} screwA ${st.slots.A.collimation.primary[0]}; distinct objects ${st.slots.A !== st.slots.B && st.slots.A.scope !== st.slots.B.scope}`);
  document.querySelector('#slotSwitch button[data-slot=B]').click();
  out.push(`after switch: heading '${heading()}', button '${copyBtn.textContent}'`);
  return out.join('\n');
})()
