import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Logger,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { CurrentUser } from '../auth/infrastructure/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/infrastructure/decorators/optional-auth.decorator';
import { IpRateLimitGuard, RateLimit } from '../analytics/ip-rate-limit.guard';
import { CreateCommentDto, CreateIdeaDto } from './idea.dto';
import { IdeaService } from './idea.service';

/**
 * Roadmap / idées (ex-GitHub issues, désormais en BDD).
 *
 * Routes volontairement identiques à l'ancien contrat GitHub pour ne pas
 * casser les clients (`/issues`, `/issues/:id/clap`).
 *
 * @OptionalAuth : endpoints publics (lecture + vote en invité possible) ;
 * si un Bearer Firebase valide est fourni, l'utilisateur est dédupliqué côté
 * serveur, sinon on utilise l'entête `X-Anon-Key`.
 */
/**
 * Rate limit uniquement sur les écritures (création, votes). Les lectures ne
 * sont pas limitées : la PWA les fait en SSR depuis une seule IP.
 * Anti-spam : 5 idées par heure et par IP.
 */
const CREATE_LIMIT = { limit: 5, windowMs: 60 * 60_000 };
/** Votes : 30 par minute et par IP (assez pour parcourir la liste, pas pour un script). */
const VOTE_LIMIT = { limit: 30, windowMs: 60_000 };

@Controller('issues')
@OptionalAuth()
export class IdeaController {
  private readonly logger = new Logger(IdeaController.name);

  constructor(private ideaService: IdeaService) {}

  @Get()
  list(@Query('labels') labels?: string) {
    // `labels` (compat GitHub) = type unique en pratique (feature|media|bug).
    return this.ideaService.list(labels);
  }

  /**
   * Synthèse de priorisation produit : ce qu'il faut développer ensuite, d'après
   * les votes des utilisateurs. ⚠️ Déclaré AVANT `:id` (sinon capté par la route
   * paramétrée). `?limit=` borne les listes top (défaut 15).
   */
  @Get('priorities')
  priorities(@Query('limit') limit?: string) {
    const n = Math.min(Math.max(Number(limit) || 15, 1), 50);
    return this.ideaService.getPriorities(n);
  }

  @Get(':id')
  getOne(@Param('id', ParseIntPipe) id: number) {
    return this.ideaService.getOne(id);
  }

  @Post()
  @UseGuards(IpRateLimitGuard)
  @RateLimit(CREATE_LIMIT)
  create(@Body() dto: CreateIdeaDto, @CurrentUser() user?: User) {
    return this.ideaService.create(dto, user?.id);
  }

  @Post(':id/clap')
  @UseGuards(IpRateLimitGuard)
  @RateLimit(VOTE_LIMIT)
  clap(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user?: User,
    @Headers('x-anon-key') anonKey?: string,
  ) {
    return this.ideaService.vote(id, { userId: user?.id, anonKey });
  }

  @Delete(':id/clap')
  @UseGuards(IpRateLimitGuard)
  @RateLimit(VOTE_LIMIT)
  unclap(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user?: User,
    @Headers('x-anon-key') anonKey?: string,
  ) {
    return this.ideaService.unvote(id, { userId: user?.id, anonKey });
  }

  /**
   * Vote CONTRE une idée. Réservé aux comptes connectés (garde-fou anti-sabotage,
   * le clap étant anonyme) : le service lève 401 sans utilisateur identifié.
   */
  @Post(':id/downvote')
  @UseGuards(IpRateLimitGuard)
  @RateLimit(VOTE_LIMIT)
  downvote(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: User) {
    return this.ideaService.downvote(id, { userId: user?.id });
  }

  @Delete(':id/downvote')
  @UseGuards(IpRateLimitGuard)
  @RateLimit(VOTE_LIMIT)
  undownvote(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user?: User,
  ) {
    return this.ideaService.undownvote(id, { userId: user?.id });
  }

  @Get(':id/comments')
  listComments(@Param('id', ParseIntPipe) id: number) {
    return this.ideaService.getComments(id);
  }

  @Post(':id/comments')
  addComment(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CreateCommentDto,
    @CurrentUser() user?: User,
  ) {
    // Commenter exige un compte (le vote, lui, reste anonyme).
    if (!user) {
      throw new UnauthorizedException('Connexion requise pour commenter');
    }
    return this.ideaService.addComment(id, user.id, dto.text);
  }
}
