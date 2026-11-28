import {
  Entity,
  Column,
  JoinColumn,
  ManyToOne,
  OneToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Index,
  CreateDateColumn,
} from 'typeorm';
import { MetaMedia } from '../../meta-media/meta-media.entity';
import { Image } from './image.entity';
import { MetaMediaType } from '../../meta-media/meta-media-type.enum';
import { Audio } from './audio.entity';
import { ContentEmbedding } from './content-embedding.entity';

@Entity()
export class Content {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ length: 30, unique: true })
  contentId: string;

  @Column({ length: 200 })
  @Index('content-title-idx')
  title: string;

  @Column('enum', { enum: MetaMediaType })
  contentType: MetaMediaType;

  @Column({ type: 'text' })
  description: string;

  @Column({ type: 'text', nullable: true })
  plainText: string;

  /** Nombre de mots du corps (calculé à l'ingestion) → temps de lecture (#158). */
  @Column({ type: 'int', nullable: true })
  wordCount: number | null;

  @Column({ type: 'timestamp' })
  publishedAt: Date;

  /** Catégories WordPress (ids) : conditions FCM de la reprise de 8h02. null = inconnues. */
  @Column('int', { array: true, nullable: true })
  categories: number[] | null;

  /** Date d'ingestion (remplie par la base à l'insertion), distincte de la date de publication. */
  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @ManyToOne(
    type => MetaMedia,
    metaMedia => metaMedia.contents,
    { onDelete: 'CASCADE' },
  )
  metaMedia: MetaMedia;

  @OneToOne(type => Image, { cascade: true, nullable: true })
  @JoinColumn()
  image: Image;

  @OneToOne(type => Audio, { cascade: true, nullable: true })
  @JoinColumn()
  audio: Audio;

  @OneToMany(() => ContentEmbedding, embedding => embedding.content, {
    cascade: true,
  })
  embeddings: ContentEmbedding[];

  get isVideo() {
    return this.contentType && this.contentType === MetaMediaType.YOUTUBE;
  }

  constructor(input?: Partial<Content>) {
    if (input) {
      Object.assign(this, input);
    }
  }
}
