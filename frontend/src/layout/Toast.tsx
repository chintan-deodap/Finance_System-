import { useUi } from '../store/ui';

export function Toast() {
  const { state } = useUi();
  if (!state.toast) return null;
  return (
    <div className="toast" role="status">
      {state.toast}
    </div>
  );
}
