import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * Lock de job entre processos, com lease (T-125a; usado pela coleta de dados
 * de mercado). Uma linha por job; `expires_at` vencido = dono morto, pode ser
 * tomado pelo upsert `... WHERE job_locks.expires_at < $now`.
 */
@Table({ tableName: 'job_locks', underscored: true, timestamps: false })
export class JobLock extends Model {
  @PrimaryKey
  @Column({ type: DataType.TEXT })
  declare name: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare holder: string;

  @Column({ type: DataType.DATE, allowNull: false })
  declare expiresAt: Date;
}
