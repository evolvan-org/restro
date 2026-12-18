import type { Bill } from '@rms/api-contract';
import { Gift } from 'lucide-react';
import type { ReactElement } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

import styles from './line-items.module.css';

export default function LineItems({
  lines,
  onComp,
}: {
  lines: Bill['lines'];
  /** When given (open bill, bill:discount), each line offers a "Comp" action (REST-133). */
  onComp?: (line: Bill['lines'][number]) => void;
}): ReactElement {
  return (
    <div className={styles.wrapper}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className={styles.quantity}>
              Qty
            </th>
            <th scope="col" className={styles.unitPrice}>
              Unit price
            </th>
            <th scope="col" className={styles.amount}>
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <td className={styles.name}>
                <span>{line.name}</span>
                {line.compedQuantity > 0 && (
                  <Badge variant="secondary" className="ml-2 align-middle">
                    Free ×{line.compedQuantity}
                  </Badge>
                )}
                <span className={styles.mobileMeta}>
                  {line.quantity} × {line.unitPrice}
                </span>
                {onComp && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="mt-1 -ml-2 text-muted-foreground"
                    onClick={() => onComp(line)}
                  >
                    <Gift aria-hidden /> Comp
                  </Button>
                )}
              </td>
              <td className={styles.quantity}>{line.quantity}</td>
              <td className={styles.unitPrice}>{line.unitPrice}</td>
              <td className={styles.amount}>{line.amount}</td>
            </tr>
          ))}
          {lines.length === 0 && (
            <tr>
              <td colSpan={4} className={styles.empty}>
                No active order items.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
