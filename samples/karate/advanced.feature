@api
Feature: Demo records
  Background:
    * def base = 'https://demo.invalid'
    * url base
    * def defaults = { label: 'sample' }

  @change
  Scenario Outline: Create <id>
    * def id = <id>
    * def payload = { id: '#(id)', meta: { label: '#(defaults.label)' } }
    Given path 'records'
    And request payload
    When method post
    Then status <code>
    And match header Content-Type contains 'json'
    And match responseHeaders['X-Demo'][0] == 'ready'
    And match response contains { id: '#(id)', note: '#null', absent: '#notpresent', title: '#string' }
    And match each response.items contains { enabled: '#boolean', key: '#notnull' }
    And match response.labels contains ['demo', 'sample']
    And match response.meta == { label: '#string', extra: '##number' }
    * def saved = response.meta.label
    * path 'records', saved
    * method get
    * status 200

    @small
    Examples: first
      | id | code |
      | 1  | 201  |
      | 2  | 202  |

    @large
    Examples: second
      | id | code |
      | 9  | 201  |

  Scenario: List
    Given path 'records'
    And param label = defaults.label
    When method get
    Then status 200
    And match each response == '#number'
