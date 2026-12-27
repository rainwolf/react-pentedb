// The candidate cell under the pointer, shared by the list and the board. An element removed under a
// resting pointer sends no mouseleave, so the hover is dropped once its candidate is no longer shown;
// otherwise it would light up again in a later position.
import { useCallback, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { selectHeatHoverCell, setHeatHoverCell } from '../../app/uiSlice';

// shown: the displayed candidates. -> [hoverCell, setHoverCell], null meaning none.
export default function useHoverCell(shown) {
  const dispatch = useDispatch();
  const hoverCell = useSelector(selectHeatHoverCell);
  const setHoverCell = useCallback((cell) => dispatch(setHeatHoverCell(cell)), [dispatch]);

  const gone = hoverCell != null && !shown.some((c) => c.move === hoverCell);
  useEffect(() => {
    if (gone) setHoverCell(null);
  }, [gone, setHoverCell]);

  return [hoverCell, setHoverCell];
}
