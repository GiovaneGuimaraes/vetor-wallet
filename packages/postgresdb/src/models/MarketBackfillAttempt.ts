import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Última tentativa de backfill por ticker (T-125b2, dono: `market-data-core`):
 * não repete no mesmo dia BRT, ticker sem histórico espera 7 dias, e
 * `checked_through` é o último candle que uma busca `ok` conferiu. Global.
 */
@Table({ tableName: 'market_backfill_attempts', underscored: true, timestamps: false })
export class MarketBackfillAttempt extends Model {
  @PrimaryKey
  @Column({ type: DataType.TEXT })
  declare ticker: string;

  @Column({ type: DataType.DATEONLY, allowNull: false })
  declare lastAttemptDate: string;

  @Column({ type: DataType.ENUM('ok', 'empty', 'error'), allowNull: false })
  declare lastStatus: 'ok' | 'empty' | 'error';

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare consecutiveFailures: number;

  @Column({ type: DataType.DATEONLY })
  declare checkedThrough: string | null;
}
