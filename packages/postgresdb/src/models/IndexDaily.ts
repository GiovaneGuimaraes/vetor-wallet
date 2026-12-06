import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Fechamento diário de índice (Ibovespa) — T-125a cria só a tabela; quem
 * escreve é a onda 2 (dono: `market-data-core`). Global, PK composta
 * `(symbol, trade_date)`, mesmas escolhas de tipo de `market_daily`.
 */
@Table({ tableName: 'index_daily', underscored: true, timestamps: false })
export class IndexDaily extends Model {
  @PrimaryKey
  @Column({ type: DataType.TEXT, allowNull: false })
  declare symbol: string;

  @PrimaryKey
  @Column({ type: DataType.DATEONLY, allowNull: false })
  declare tradeDate: string;

  @Column({ type: DataType.DOUBLE, allowNull: false })
  declare close: number;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare source: string;

  @Column({ type: DataType.INTEGER, allowNull: false })
  declare isFinal: number;

  @Column({ type: DataType.DATE, allowNull: false })
  declare capturedAt: Date;
}
