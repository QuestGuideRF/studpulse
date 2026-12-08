<?php

declare(strict_types=1);

// Описывает объекты карты кампуса и хранит источники сведений об адресах и расположении.

$source = 'https://www.mpei.ru/AboutUniverse/Contact/Pages/Sheme.aspx';
$plan = 'https://mpei.ru/AboutUniverse/OficialInfo/Orders2022/MPEI-22-505.pdf';
$addresses = 'https://mpei.ru/Structure/achh/legald/dplr/Documents/table.pdf';
$dorms = 'https://mpei.ru/Structure/achh/lefortovo/Pages/dormitory-complex.aspx';
$departments = 'https://mpei.ru/structure/subdivision/pages/default.aspx';
$place = static function (
    string $id,
    string $name,
    string $address,
    string $category,
    array $point,
    array $options = [],
) use ($source): array {
    return [
        'id' => $id,
        'name' => $name,
        'address' => 'Москва, ' . $address,
        'category' => $category,
        'lon' => $point[0],
        'lat' => $point[1],
        'source' => $source,
        ...$options,
    ];
};
$building = static function (string $id, string $code, string $address, array $point, array $options = []) use ($place, $plan): array {
    return $place(
        $id,
        'Корпус ' . $code,
        $address,
        'Корпуса',
        $point,
        ['codes' => [$code], 'label' => $code, 'source' => $plan, ...$options]
    );
};
$street = 'Красноказарменная улица, ';
$energy = 'Энергетический проезд, ';
$dormStreet = 'Энергетическая улица, ';
$stadium = '2-й Краснокурсантский проезд, 12, стр. 1';
$studentCenter = $dormStreet . '14, корп. 5, стр. 1';
$main = 'Главное учебное здание';
$administration = 'Учебно-административное здание';
$points = [
    'a' => [37.70756, 55.75576],
    'b' => [37.70763, 55.75512],
    'v' => [37.70871, 55.75532],
    'g' => [37.70898, 55.75468],
    'd' => [37.71001, 55.75493],
    'e' => [37.70331, 55.75672],
    'zh' => [37.70748, 55.75438],
    'z' => [37.70669, 55.75427],
    'i' => [37.70829, 55.75388],
    'k' => [37.70937, 55.75372],
    'l' => [37.70966, 55.75325],
    'm' => [37.70463, 55.75674],
    'n' => [37.70400, 55.75717],
    'o' => [37.70946, 55.75677],
    'p' => [37.70844, 55.75592],
    'r' => [37.70677, 55.75369],
    's' => [37.70245, 55.75749],
    't' => [37.70911, 55.75634],
    'u' => [37.70695, 55.75402],
    'f' => [37.70558, 55.75774],
    'eh' => [37.70934, 55.75512],
    'kh' => [37.70995, 55.75700],
    'ts' => [37.70984, 55.75541],
    'ch' => [37.70908, 55.75500],
    'sh' => [37.71079, 55.75657],
    'stadium' => [37.70368, 55.76232],
    'pool' => [37.70445, 55.75841],
    'dorm-1' => [37.71243, 55.75741],
    'dorm-2' => [37.70890, 55.75885],
    'dorm-3' => [37.70755, 55.75869],
    'dorm-4' => [37.70597, 55.75968],
    'dorm-5' => [37.70399, 55.75977],
    'dorm-6' => [37.70406, 55.76039],
    'dorm-7' => [37.70555, 55.76600],
    'dorm-8' => [37.70505, 55.76644],
    'student-center' => [37.70664, 55.75786],
];
$department = static function (string $id, string $name, string $address, string $at, string $label, string $location) use ($place, $points, $departments): array {
    return $place(
        $id,
        'Кафедра ' . $name,
        $address,
        'Кафедры',
        $points[$at],
        ['detail' => $location, 'label' => $label, 'source' => $departments]
    );
};

return [
    $building(
        'a',
        'А',
        $street . '17, стр. 1А',
        $points['a'],
        ['detail' => $main, 'source' => $addresses]
    ),
    $building(
        'b',
        'Б',
        $street . '17, стр. 1Б',
        $points['b'],
        ['detail' => $main, 'source' => $addresses]
    ),
    $building(
        'v',
        'В',
        $street . '17, стр. 1Г',
        $points['v'],
        ['detail' => $main, 'source' => $addresses]
    ),
    $building(
        'g',
        'Г',
        $street . '17, стр. 1Д',
        $points['g'],
        ['detail' => $main, 'source' => $addresses]
    ),
    $building(
        'd',
        'Д',
        $street . '17, стр. 1Ж',
        $points['d'],
        ['detail' => $main, 'source' => $addresses]
    ),
    $building('e', 'Е', $street . '13, стр. 1', $points['e']),
    $building(
        'zh',
        'Ж',
        $street . '14, стр. 1',
        $points['zh'],
        ['detail' => $administration, 'source' => $addresses]
    ),
    $building(
        'z',
        'З',
        $street . '14, стр. 1А',
        $points['z'],
        ['detail' => $administration, 'source' => $addresses]
    ),
    $building(
        'i',
        'И',
        $street . '14, стр. 1',
        $points['i'],
        ['detail' => $administration, 'source' => $addresses]
    ),
    $building(
        'k',
        'К',
        $street . '14, стр. 1',
        $points['k'],
        ['detail' => $administration, 'source' => $addresses]
    ),
    $building(
        'l',
        'Л',
        $street . '14, стр. 1Б',
        $points['l'],
        ['detail' => $administration, 'source' => $addresses]
    ),
    $building('m', 'М', $street . '13', $points['m']),
    $building('n', 'Н', $street . '13, стр. 6', $points['n']),
    $building('o', 'О', $street . '17Г, стр. 1', $points['o']),
    $building('p', 'П', $street . '17, стр. 3', $points['p']),
    $building('r', 'Р', $street . '14, стр. 10', $points['r']),
    $building('s', 'С', $street . '13С', $points['s']),
    $building('t', 'Т', $street . '17, стр. 4', $points['t']),
    $building('u', 'У', $street . '14, стр. 3', $points['u']),
    $building('f', 'Ф', $energy . '3, стр. 2', $points['f']),
    $building('kh', 'Х', $dormStreet . '16, корп. 3', $points['kh']),
    $building('ts', 'Ц', $street . '17, стр. 8', $points['ts']),
    $building('ch', 'Ч', $street . '17, стр. 23', $points['ch']),
    $building('sh', 'Ш', $street . '17Г, стр. 3', $points['sh']),
    $building('eh', 'Э', $street . '17, стр. 24', $points['eh']),
    $department('dep-math', 'высшей математики', $street . '17', 'b', 'ВМ', 'Корпус Б · Б-308'),
    $department(
        'dep-physics',
        'физики им. В. А. Фабриканта',
        $street . '17',
        'a',
        'Физ',
        'Корпус А · А-201'
    ),
    $department(
        'dep-nuclear',
        'атомных электрических станций',
        $street . '17, стр. 4',
        't',
        'АЭС',
        'Корпус Т · Т-302'
    ),
    $department(
        'dep-thermal',
        'тепловых электрических станций',
        $street . '17, стр. 4',
        't',
        'ТЭС',
        'Корпус Т · Т-509'
    ),
    $department(
        'dep-heat',
        'инженерной теплофизики им. В. А. Кириллина',
        $street . '17, стр. 4',
        't',
        'ИТФ',
        'Корпус Т · Т-205'
    ),
    $department(
        'dep-electric',
        'теоретических основ электротехники',
        $street . '14',
        'z',
        'ТОЭ',
        'Корпус З · З-208'
    ),
    $department(
        'dep-relay',
        'релейной защиты и автоматизации энергосистем',
        $street . '17',
        'd',
        'РЗиАЭ',
        'Корпус Д · Д-104'
    ),
    $department(
        'dep-autodrive',
        'автоматизированного электропривода',
        $street . '13, стр. 1',
        'e',
        'АЭП',
        'Корпус Е · Е-200'
    ),
    $department('dep-design', 'дизайна', $street . '13С', 's', 'Диз', 'Корпус С · С-605'),
    $department('dep-history', 'истории и культурологии', $street . '14', 'z', 'ИиК', 'Корпус З · З-211'),
    $department(
        'dep-public-relations',
        'рекламы, связей с общественностью и лингвистики',
        $street . '13',
        'm',
        'РСиЛ',
        'Корпус М · М-913А'
    ),
    $department(
        'dep-innovation',
        'инновационных технологий наукоёмких отраслей',
        $street . '17Г, стр. 3',
        'sh',
        'ИТНО',
        'Корпус Ш · 3 этаж'
    ),
    $department('dep-sports', 'физкультуры и спорта', $stadium, 'stadium', 'ФиС', 'Стадион «Энергия»'),
    $place(
        'stadium',
        'Легкоатлетический стадион «Энергия»',
        $stadium,
        'Спорт',
        $points['stadium'],
        [
            'keywords' => [
                'ФКиС',
                'Легкоатлетический манеж',
                'физкультура',
                'футбольное поле',
                'теннис',
                'минифутбол',
                'баскетбол',
                'хоккей',
                'воркаут',
                'скалодром',
                'спортивные объекты',
            ],
        ]
    ),
    $place(
        'volleyball',
        'Волейбольная площадка',
        $stadium,
        'Спорт',
        [37.70409, 55.76240],
        ['detail' => 'Стадион «Энергия», № 5 на схеме', 'keywords' => ['волейбол']]
    ),
    $place(
        'beach-volleyball',
        'Площадка пляжного волейбола',
        $stadium,
        'Спорт',
        [37.70254, 55.76172],
        ['detail' => 'Стадион «Энергия», № 6 на схеме', 'keywords' => ['волейбол']]
    ),
    $place(
        'pool',
        'Бассейн МЭИ',
        $energy . '3, стр. 3',
        'Спорт',
        $points['pool'],
        ['keywords' => ['плавание']]
    ),
    $place(
        'gym',
        'Спортивный зал',
        $street . '13, стр. 4',
        'Спорт',
        [37.70493, 55.75672],
        ['keywords' => ['спортзал', 'физкультура']]
    ),
    $place(
        'sambo',
        'Институт развития самбо им. А. А. Харлампиева',
        $energy . '3, стр. 2',
        'Спорт',
        $points['f'],
        ['keywords' => ['единоборства']]
    ),
    $place(
        'martial-arts',
        'Спортивный зал по единоборствам',
        $dormStreet . '18',
        'Спорт',
        $points['dorm-1'],
        ['detail' => 'Общежитие № 1']
    ),
    $place(
        'gym-n',
        'Многофункциональный спортивный зал',
        $street . '13, стр. 6',
        'Спорт',
        $points['n'],
        ['detail' => 'Корпус Н', 'keywords' => ['спортзал']]
    ),
    $place(
        'gym-f',
        'Волейбольный и гимнастический залы',
        $energy . '3, стр. 2',
        'Спорт',
        $points['f'],
        ['detail' => 'Корпус Ф', 'keywords' => ['волейбол', 'гимнастика']]
    ),
    $place(
        'food-1',
        'Столовая № 1',
        $street . '17',
        'Еда',
        $points['v'],
        ['detail' => 'Корпус В, 0 этаж']
    ),
    $place('food-2', 'Пиццерия', $street . '17', 'Еда', $points['v'], ['detail' => 'Корпус В, 0 этаж']),
    $place('food-3', 'Буфет корпуса Б', $street . '17', 'Еда', $points['b'], ['detail' => '2 этаж']),
    $place('food-4', 'Блинная', $street . '17', 'Еда', $points['g'], ['detail' => 'Корпус Г, 3 этаж']),
    $place('food-5', 'Буфет корпуса З', $street . '14', 'Еда', $points['z'], ['detail' => '1 этаж']),
    $place(
        'food-6',
        'Столовая № 5',
        $street . '13',
        'Еда',
        $points['m'],
        ['detail' => 'Корпус М, 5 этаж']
    ),
    $place('food-7', 'Буфет корпуса М', $street . '13', 'Еда', $points['m'], ['detail' => '7 этаж']),
    $place('food-8', 'Кафе корпуса М', $street . '13', 'Еда', $points['m'], ['detail' => '1 этаж']),
    $place(
        'food-9',
        'Буфет корпуса С',
        $street . '13С',
        'Еда',
        $points['s'],
        ['detail' => 'Цокольный этаж']
    ),
    $place('food-10', 'Столовая № 10', 'улица Лапина, 17Б', 'Еда', [37.71160, 55.75647]),
    $place(
        'food-11',
        'Столовая корпуса Е',
        $street . '13, стр. 1',
        'Еда',
        $points['e'],
        ['source' => $plan]
    ),
    $place(
        'food-12',
        'Столовая в общежитии № 7',
        '1-я улица Синичкина, 3, корп. 1',
        'Еда',
        $points['dorm-7'],
        ['detail' => '1 этаж', 'source' => $plan]
    ),
    $place('food-i', 'Буфет корпуса И', $street . '14', 'Еда', $points['i'], ['detail' => '1 этаж']),
    $place('food-k', 'Буфет корпуса К', $street . '14', 'Еда', $points['k'], ['detail' => '1 этаж']),
    ...array_map(
        static fn(string $address, int $number): array => $place(
            'dorm-' . $number,
            'Общежитие № ' . $number,
            $address,
            'Общежития',
            $points['dorm-' . $number],
            ['label' => (string) $number, 'source' => $dorms]
        ),
        [
            $dormStreet . '18',
            $dormStreet . '14, корп. 1',
            $dormStreet . '14, корп. 4',
            $dormStreet . '10, корп. 1',
            $dormStreet . '8, корп. 2',
            $dormStreet . '6',
            '1-я улица Синичкина, 3, корп. 1',
            '1-я улица Синичкина, 3, корп. 1А',
        ],
        range(1, 8)
    ),
    $place(
        'library',
        'Научно-техническая библиотека',
        $street . '13, стр. 3',
        'Сервисы',
        [37.70445, 55.75610],
        ['label' => 'НТБ', 'keywords' => ['книги'], 'codes' => ['НТБ'], 'source' => $addresses]
    ),
    $place(
        'book-yard',
        'Книжный дворик',
        $street . '13',
        'Сервисы',
        $points['m'],
        ['detail' => 'Корпус М', 'source' => $plan]
    ),
    $place(
        'culture',
        'Дом культуры',
        $energy . '3, стр. 1',
        'Сервисы',
        [37.70820, 55.75742],
        ['label' => 'ДК', 'codes' => ['ДК']]
    ),
    $place(
        'assembly-large',
        'Большой актовый зал',
        $street . '17',
        'Сервисы',
        $points['v'],
        [
            'label' => 'БАЗ',
            'detail' => 'Корпус В, 3 этаж',
            'keywords' => ['БАЗ'],
            'source' => $plan,
        ]
    ),
    $place(
        'assembly-small',
        'Малый актовый зал',
        $street . '14',
        'Сервисы',
        $points['i'],
        [
            'label' => 'МАЗ',
            'detail' => 'Корпус И, 4 этаж',
            'keywords' => ['МАЗ'],
            'source' => $plan,
        ]
    ),
    $place(
        'campus-office',
        'Дирекция студгородка «Лефортово»',
        $dormStreet . '6',
        'Сервисы',
        $points['dorm-6'],
        ['detail' => 'Общежитие № 6', 'keywords' => ['паспортный стол'], 'source' => $dorms]
    ),
    $place(
        'medical-a',
        'Медпункт А-220',
        $street . '17',
        'Сервисы',
        $points['a'],
        ['detail' => 'Корпус А', 'keywords' => ['медицинский пункт'], 'source' => $plan]
    ),
    $place(
        'medical-pool',
        'Медпункт в бассейне',
        $energy . '3, стр. 3',
        'Сервисы',
        $points['pool'],
        ['keywords' => ['медицинский пункт'], 'source' => $plan]
    ),
    $place(
        'medical-stadium',
        'Медпункт на стадионе',
        $stadium,
        'Сервисы',
        $points['stadium'],
        [
            'detail' => 'Кафедра физкультуры и спорта',
            'keywords' => ['медицинский пункт'],
            'source' => $plan,
        ]
    ),
    $place(
        'sanatorium',
        'Санаторий-профилакторий',
        $dormStreet . '8, корп. 3',
        'Сервисы',
        [37.70452, 55.75957]
    ),
    $place(
        'student-council',
        'Объединённый студенческий совет',
        $studentCenter,
        'Сервисы',
        $points['student-center'],
        ['detail' => 'Аудитория 201', 'keywords' => ['студцентр', 'ОСС'], 'source' => $plan]
    ),
    $place(
        'student-union',
        'Профсоюзная организация студентов',
        $studentCenter,
        'Сервисы',
        $points['student-center'],
        ['detail' => 'Аудитория 127', 'keywords' => ['профсоюз', 'студцентр'], 'source' => $plan]
    ),
    $place(
        'student-policy',
        'Управление молодёжной политики и воспитательной работы',
        $studentCenter,
        'Сервисы',
        $points['student-center'],
        ['detail' => 'Аудитория 213', 'keywords' => ['УМВР', 'студцентр'], 'source' => $plan]
    ),
    $place(
        'student-leisure',
        'Управление организации отдыха и оздоровления',
        $dormStreet . '14, корп. 6',
        'Сервисы',
        [37.70774, 55.75783],
        ['source' => $plan]
    ),
];
